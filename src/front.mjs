import { createHash } from 'node:crypto'
import { createServer, request as ask } from 'node:http'
import { LOOPBACK } from './runner.mjs'
import { HEADER } from './shared/app.mjs'
import { ownWay } from './shared/public.mjs'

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

const headersFor = (request, { keepConnection, copy } = {}) => {
  const headers = { ...request.headers, 'x-forwarded-host': request.headers.host, 'x-forwarded-proto': 'http', 'x-forwarded-for': request.socket.remoteAddress || '' }
  if (!keepConnection) delete headers.connection
  delete headers[HEADER]
  if (copy) headers[HEADER] = copy.name
  return headers
}

const atAddress = (value, port, url) => value.replace(new RegExp(`^https?://(?:localhost|127\\.0\\.0\\.1|\\[::1\\]):${port}(?=[/?#]|$)`, 'i'), url)

const ASSET = /\/_next\/(?!image(?:$|\?|\/))/

const pathFor = (copy, unit, url, { basePath = '' } = {}) => {
  const [path, query] = url.split(/\?(.*)/s)
  if (!path.startsWith(`${basePath}/`) || ASSET.test(url)) return url
  const own = (inside) => basePath + ownWay({ out: unit.shared.out, name: copy.name, dir: copy.dir, path: inside })
  const inside = path.slice(basePath.length)
  if (!/^\/_next\/image\/?$/.test(inside)) return own(inside) + (query === undefined ? '' : `?${query}`)
  const asked = new URLSearchParams(query)
  const image = asked.get('url') ?? ''
  if (!image.startsWith(`${basePath}/`)) return url
  asked.set('url', own(image.slice(basePath.length)))
  return `${path}?${asked}`
}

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
const RESTART_MOST_MS = 60_000
const RESETS_MOST = 3
const wait = (ms) => new Promise((done) => setTimeout(done, ms))

export const createFront = ({ copyOf, copies, keeper, seatOf, units, urlOf }) => {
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

  const reach = async (copy, path) => {
    for (let turn = 0; ; turn += 1) {
      const seat = seatOf(copy)
      const unit = seat.copy
      if (!unit.shared) return { seat, port: await keeper.wake(seat), path }
      if (!seat.server) unit.shared.first = { name: copy.name, dir: copy.dir }
      let port
      try {
        port = await keeper.wake(seat)
      } catch (error) {
        if (seat.state !== 'asleep' || turn > 2) throw error
        units.giveUp(unit, error.message)
        continue
      }
      const { server } = seat
      try {
        if (server.copies?.has(copy.name) && ASSET.test(path)) return { seat, port, path }
        server.facts = await units.enter(seat, copy)
        return { seat, port, path: pathFor(copy, unit, path, server.facts) }
      } catch (error) {
        if (error.refused) units.giveUp(unit, error.message, copy)
        else if (turn > 2) throw error
        else await wait(300)
      }
    }
  }

  const addTab = (seat, tab) => { seat.tabs.add(tab); if (seat.copy.shared) units.tellTabs(seat, tab.of) }
  const dropTab = (seat, tab) => { const had = seat.tabs.delete(tab); if (had && seat.copy.shared) units.tellTabs(seat, tab.of); return had }

  const serve = async (request, response) => {
    const copy = copyOf(request.headers.host)
    if (!copy) return listPage(request, response)
    const before = seatOf(copy)
    const stream = isStream(request)
    if (stream && before.state !== 'awake') return holdQuietly(before, () => response.destroy(), (then) => response.once('close', then))

    let counted = before
    counted.busy += 1
    const uncount = () => {
      if (!counted) return
      counted.busy -= 1
      keeper.touch(counted)
      counted = null
    }
    response.once('close', uncount)

    let found
    try {
      found = await reach(copy, request.url)
    } catch (error) {
      return refuse(request, response, 502, `${copy.id} did not open: ${error.message}`, { lines: keeper.troubleOf(seatOf(copy)).log })
    }
    const { seat, port, path } = found
    if (counted && counted !== seat) { uncount(); seat.busy += 1; counted = seat }
    const { first, server } = seat
    if (response.destroyed) return first?.resolve()

    const answer = (said) => {
      if (stream) {
        uncount()
        const tab = { of: copy, copy: copy.name, hold: () => { dropTab(seat, tab); response.destroy() } }
        addTab(seat, tab)
        response.once('close', () => dropTab(seat, tab))
      }
      const headers = pairs(said.rawHeaders)
        .filter(([name]) => !HOP.has(name.toLowerCase()))
        .map(([name, value]) => [name, name.toLowerCase() === 'location' ? atAddress(value, port, `http://${request.headers.host}`) : value])
      response.writeHead(said.statusCode, said.statusMessage, headers.flat())
      said.once('end', first.resolve)
      said.once('error', () => response.destroy())
      said.pipe(response)
    }
    const hasNoBody = ['GET', 'HEAD'].includes(request.method)
    const began = Date.now()
    let inner
    let resets = 0
    const comesBack = ({ code }) => code === 'ECONNREFUSED' || (code === 'ECONNRESET' && (resets += 1) <= RESETS_MOST)
    response.once('close', () => { if (!response.writableFinished) inner?.destroy() })
    const forward = () => {
      inner = ask({ ...LOOPBACK, port, agent: false, method: request.method, path, headers: headersFor(request, { copy: seat.copy.shared && copy }) }, answer)
      inner.once('error', (error) => {
        if (hasNoBody && !response.headersSent && !response.destroyed && seat.server === server && Date.now() - began < RESTART_MOST_MS && comesBack(error)) return setTimeout(forward, 200)
        first.resolve()
        refuse(request, response, 502, `${copy.id} stopped answering: ${error.message}`, { lines: keeper.troubleOf(seat).log })
      })
      if (hasNoBody) inner.end()
      else request.pipe(inner)
    }
    forward()
  }

  const upgrade = (request, socket, head) => {
    socket.on('error', () => socket.destroy())
    const copy = copyOf(request.headers.host)
    if (!copy) return socket.destroy()
    const seat = seatOf(copy)
    const letGo = () => socket.destroy()
    const live = LIVE_PATH.test(request.url)
    if (seat.state !== 'awake') {
      if (!live || !request.headers['sec-websocket-key']) return letGo()
      holdQuietly(seat, letGo, (then) => socket.once('close', then))
      return answerAndStaySilent(request, socket)
    }

    const inner = ask({ ...LOOPBACK, port: seat.server.port, agent: false, method: request.method, path: request.url, headers: headersFor(request, { keepConnection: true, copy: seat.copy.shared && copy }) })
    inner.once('error', letGo)
    inner.once('response', letGo)
    inner.once('upgrade', (said, far, rest) => {
      const tab = {
        of: copy,
        copy: copy.name,
        hold: () => {
          dropTab(seat, tab)
          if (!live) return letGo()
          far.unpipe(socket)
          socket.unpipe(far)
          socket.resume()
          seat.held.add(letGo)
          far.destroy()
        }
      }
      addTab(seat, tab)
      keeper.touch(seat)
      far.on('error', () => far.destroy())
      far.once('close', () => { if (dropTab(seat, tab)) letGo() })
      socket.once('close', () => { dropTab(seat, tab); seat.held.delete(letGo); far.destroy() })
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
