import { createHash } from 'node:crypto'
import { createServer, request as ask } from 'node:http'

const ACTIVE_FRAME = 200
const LIVE_PATH = /^[^?]*\/(?:_next|@vite|__[\w-]+)(?:\/|$|\?)|[?&]token=/
const WEBSOCKET_MARK = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding'])
const ANSI = /\u001b\[[0-9;]*m/g

const escape = (text) => String(text).replace(/[&<>"]/g, (one) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[one])
const plain = (text) => String(text || '').replace(ANSI, '')

const page = (title, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(title)}</title><style>:root{color-scheme:light dark}body{font:15px/1.5 system-ui;margin:10vh auto;max-width:760px;padding:0 24px}h1{font-size:20px}pre{background:#111;color:#eee;padding:16px;border-radius:8px;overflow:auto;font-size:12px}</style><h1>${escape(title)}</h1>${body}</html>`

const refuse = (request, response, status, title, { lines = '', html = '' } = {}) => {
  if (response.destroyed || response.headersSent) return response.destroy()
  const asPage = String(request.headers.accept || '').includes('text/html')
  const text = plain(lines)
  response.writeHead(status, { 'content-type': `${asPage ? 'text/html' : 'text/plain'}; charset=utf-8`, 'cache-control': 'no-store' })
  response.end(asPage ? page(title, html || (text ? `<pre>${escape(text)}</pre>` : '')) : `${title}\n${text}\n`)
}

const headersFor = (request, keepConnection) => {
  const headers = { ...request.headers, 'x-forwarded-host': request.headers.host, 'x-forwarded-proto': 'http', 'x-forwarded-for': request.socket.remoteAddress || '' }
  if (!keepConnection) delete headers.connection
  return headers
}

const atAddress = (value, port, url) => value.replace(new RegExp(`^https?://(?:localhost|127\\.0\\.0\\.1|\\[::1\\]):${port}(?=[/?#]|$)`, 'i'), url)

const pairs = (raw) => Array.from({ length: raw.length / 2 }, (_, at) => [raw[at * 2], raw[at * 2 + 1]])

const switchProtocols = (socket, headers) => socket.write(`HTTP/1.1 101 Switching Protocols\r\n${headers.map(([name, value]) => `${name}: ${value}\r\n`).join('')}\r\n`)

const answerAndStaySilent = (request, socket) => {
  const { 'sec-websocket-key': key, 'sec-websocket-protocol': wanted } = request.headers
  const accept = createHash('sha1').update(`${key}${WEBSOCKET_MARK}`).digest('base64')
  const protocol = wanted ? [['Sec-WebSocket-Protocol', wanted.split(',')[0].trim()]] : []
  switchProtocols(socket, [['Upgrade', 'websocket'], ['Connection', 'Upgrade'], ['Sec-WebSocket-Accept', accept], ...protocol])
  socket.resume()
}

const isStream = (request) => String(request.headers.accept || '').includes('text/event-stream')

export const createFront = ({ copyOf, copies, keeper, urlOf }) => {
  const listPage = (request, response) => {
    const own = /(^|\.)localhost(:\d+)?$/i.test(request.headers.host || '')
    const all = own ? copies() : []
    const items = all.map((copy) => `<li><a href="${escape(urlOf(copy))}">${escape(copy.id)}</a>`).join('')
    refuse(request, response, 404, 'There is no copy at this address', { lines: all.map(urlOf).join('\n'), html: `<ul>${items}</ul>` })
  }

  const holdQuietly = (seat, letGo, onClose) => {
    seat.held.add(letGo)
    onClose(() => seat.held.delete(letGo))
  }

  const serve = async (request, response) => {
    const copy = copyOf(request.headers.host)
    if (!copy) return listPage(request, response)
    const seat = keeper.seatOf(copy)
    const stream = isStream(request)
    if (stream && seat.state !== 'awake') return holdQuietly(seat, () => response.destroy(), (then) => response.once('close', then))

    let counted = true
    seat.busy += 1
    const uncount = () => {
      if (!counted) return
      counted = false
      seat.busy -= 1
      keeper.touch(seat)
    }
    response.once('close', uncount)

    let port = 0
    try {
      port = await keeper.wake(seat)
    } catch (error) {
      return refuse(request, response, 502, `${copy.id} did not open: ${error.message}`, { lines: keeper.troubleOf(seat).log })
    }
    const { first } = seat
    if (response.destroyed) return first.resolve()

    const inner = ask({ host: 'localhost', port, agent: false, method: request.method, path: request.url, headers: headersFor(request) }, (said) => {
      if (stream) {
        uncount()
        const tab = { hold: () => { seat.tabs.delete(tab); response.destroy() } }
        seat.tabs.add(tab)
        response.once('close', () => seat.tabs.delete(tab))
      }
      const headers = pairs(said.rawHeaders)
        .filter(([name]) => !HOP.has(name.toLowerCase()))
        .map(([name, value]) => [name, name.toLowerCase() === 'location' ? atAddress(value, port, `http://${request.headers.host}`) : value])
      response.writeHead(said.statusCode, said.statusMessage, headers.flat())
      said.once('end', first.resolve)
      said.once('error', () => response.destroy())
      said.pipe(response)
    })
    inner.once('error', (error) => {
      first.resolve()
      refuse(request, response, 502, `${copy.id} stopped answering: ${error.message}`, { lines: keeper.troubleOf(seat).log })
    })
    response.once('close', () => { if (!response.writableFinished) inner.destroy() })
    request.pipe(inner)
  }

  const upgrade = (request, socket, head) => {
    socket.on('error', () => socket.destroy())
    const copy = copyOf(request.headers.host)
    if (!copy) return socket.destroy()
    const seat = keeper.seatOf(copy)
    const letGo = () => socket.destroy()
    const live = LIVE_PATH.test(request.url)
    if (seat.state !== 'awake') {
      if (!live || !request.headers['sec-websocket-key']) return letGo()
      holdQuietly(seat, letGo, (then) => socket.once('close', then))
      return answerAndStaySilent(request, socket)
    }

    const inner = ask({ host: 'localhost', port: seat.server.port, agent: false, method: request.method, path: request.url, headers: headersFor(request, true) })
    inner.once('error', letGo)
    inner.once('response', letGo)
    inner.once('upgrade', (said, far, rest) => {
      const tab = {
        hold: () => {
          seat.tabs.delete(tab)
          if (!live) return letGo()
          far.unpipe(socket)
          socket.unpipe(far)
          socket.resume()
          seat.held.add(letGo)
          far.destroy()
        }
      }
      seat.tabs.add(tab)
      keeper.touch(seat)
      far.on('error', () => far.destroy())
      far.once('close', () => { if (seat.tabs.delete(tab)) letGo() })
      socket.once('close', () => { seat.tabs.delete(tab); seat.held.delete(letGo); far.destroy() })
      far.on('data', (piece) => { if (piece.length > ACTIVE_FRAME) keeper.touch(seat) })
      switchProtocols(socket, pairs(said.rawHeaders))
      if (rest.length) socket.write(rest)
      if (head.length) far.write(head)
      far.pipe(socket).pipe(far)
    })
    inner.end()
  }

  const server = createServer({ requestTimeout: 0 }, serve)
  server.on('upgrade', upgrade)
  return server
}
