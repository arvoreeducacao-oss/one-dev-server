import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openGate } from '../src/gate.mjs'
import { places } from '../src/places.mjs'

const NONCE = Buffer.from('the sample nonce').toString('base64')

export const wait = (ms) => new Promise((done) => setTimeout(done, ms))

export const until = async (check, what, most = 8000) => {
  for (const end = Date.now() + most; Date.now() < end; await wait(20)) {
    const value = await check()
    if (value) return value
  }
  throw new Error(`waited too long: ${what}`)
}

const endings = new WeakMap()

export const atEnd = (t, ending) => {
  if (!endings.has(t)) {
    endings.set(t, [])
    t.after(async () => { for (const one of endings.get(t).toReversed().sort((x, y) => x.last - y.last)) await one.ending() })
  }
  endings.get(t).push(ending)
}

export const tempFolder = (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ods-')))
  atEnd(t, { last: 1, ending: () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) })
  return dir
}

const SERVER = `
import { appendFileSync } from 'node:fs'
import { createServer } from 'node:http'
const say = (what) => appendFileSync('events.log', JSON.stringify({ what, at: Date.now(), pid: process.pid }) + '\\n')
say('start')
if (process.env.FALL) { console.error('boom <b>' + process.env.FALL + '</b>'); process.exit(3) }
let cuts = 0
const server = createServer(async (request, response) => {
  if (request.url === '/slow') await new Promise((done) => setTimeout(done, 700))
  if (request.url === '/cut' && (cuts += 1) < 3) return request.socket.destroy()
  if (request.url === '/always-cut') { say('cut'); return request.socket.destroy() }
  if (request.url === '/fall') { console.error('fell on request'); process.exit(4) }
  if (request.url.startsWith('/to?')) { response.writeHead(307, { location: decodeURIComponent(request.url.slice(4)).replace('PORT', process.env.PORT) }); return response.end() }
  if (request.url === '/events') { response.writeHead(200, { 'content-type': 'text/event-stream' }); return response.write('data: hi\\n\\n') }
  let body = ''
  for await (const piece of request) body += piece
  await new Promise((done) => setTimeout(done, Number(process.env.WAIT || 0)))
  response.setHeader('set-cookie', ['a=1', 'b=2'])
  say('answer')
  response.end(JSON.stringify({ headers: request.headers, body, env: process.env, pid: process.pid, url: request.url }))
})
server.on('upgrade', (request, socket) => {
  socket.write('HTTP/1.1 101 Switching Protocols\\r\\nupgrade: websocket\\r\\nconnection: upgrade\\r\\n\\r\\n')
  socket.on('data', (piece) => socket.write(piece))
  socket.on('error', () => {})
})
server.listen(Number(process.env.PORT), process.env.LISTEN || 'localhost')
`

export const project = (dir, { name = 'shop', plan = {} } = {}) => {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'server.mjs'), SERVER)
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, oneDevServer: { command: 'exec node server.mjs', ...plan } }))
  return dir
}

export const gateFor = async (t, settings = {}, more = {}) => {
  const at = places(join(tempFolder(t), 'home'))
  const gate = await openGate({ at, settings: { port: 0, sleepAfterMinutes: 10, sleepWithTabMinutes: 10, mostAwake: 4, ...settings }, tell: () => {}, sweepEvery: 40, ...more })
  atEnd(t, { last: 0, ending: gate.close })
  return Object.assign(gate, { at })
}

export const get = (gate, host, path = '/', { method = 'GET', headers = {}, body } = {}) => new Promise((done, fail) => {
  const asked = request({ host: '127.0.0.1', port: gate.port, path, method, agent: false, headers: { ...headers, host: `${host}:${gate.port}` } }, async (said) => {
    let text = ''
    try { for await (const piece of said) text += piece } catch (error) { return fail(error) }
    done({ status: said.statusCode, headers: said.headers, text, json: () => JSON.parse(text) })
  })
  asked.once('error', fail)
  asked.end(body)
})

export const tab = (gate, host, path = '/_next/webpack-hmr', headers = {}) => new Promise((done) => {
  const asked = request({ host: '127.0.0.1', port: gate.port, path, agent: false, headers: { host: `${host}:${gate.port}`, connection: 'upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': NONCE, ...headers } })
  const state = { closed: false, connected: false, got: '', socket: null }
  asked.once('socket', (socket) => {
    state.socket = socket
    socket.once('close', () => { state.closed = true })
    socket.once('connect', () => done(state))
  })
  asked.once('upgrade', (said, socket) => {
    state.connected = true
    state.headers = said.headers
    socket.on('data', (piece) => { state.got += piece })
    socket.on('error', () => {})
  })
  asked.on('error', () => { state.closed = true })
  asked.end()
})

export const isAlive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }

export const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'pipe', encoding: 'utf8' })
