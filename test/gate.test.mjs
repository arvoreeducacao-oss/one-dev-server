import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { call } from '../src/client.mjs'
import { gateFor, get, git, isAlive, project, tab, tempFolder, until, wait } from './helpers.mjs'

const up = (gate, from, name) => call('up', { from, name, node: process.execPath }, gate.at)
const stateOf = async (gate, id) => (await call('list', {}, gate.at)).find((one) => one.id === id)
const events = (dir) => readFileSync(join(dir, 'events.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
const SECOND = 1 / 60

test('a worktree is named after its folder and the main checkout is main', async (t) => {
  const root = tempFolder(t)
  const main = project(join(root, 'shop'))
  git(main, 'init', '-q')
  git(main, 'add', '.')
  git(main, 'commit', '-qm', 'one')
  git(main, 'worktree', 'add', '-q', '-b', 'new-cart', join(root, '.wt-New_Cart'))
  const gate = await gateFor(t)
  assert.equal((await up(gate, main)).id, 'main.shop')
  assert.equal((await up(gate, join(root, '.wt-New_Cart'))).id, 'new-cart.shop')
  assert.equal((await up(gate, main)).id, 'main.shop')
})

test('two folders with the same name get two addresses', async (t) => {
  const root = tempFolder(t)
  const gate = await gateFor(t)
  const one = await up(gate, project(join(root, 'a/cart')))
  const two = await up(gate, project(join(root, 'b/cart')))
  assert.deepEqual([one.id, two.id], ['cart.shop', 'cart-2.shop'])
  assert.equal(two.url, `http://cart-2.shop.localhost:${gate.port}`)
})

test('a server is found on any of the two local addresses', async (t) => {
  const root = tempFolder(t)
  const gate = await gateFor(t)
  for (const [name, LISTEN] of [['four', '127.0.0.1'], ['six', '::1']]) {
    const copy = await up(gate, project(join(root, name), { plan: { env: { LISTEN } } }))
    const said = await get(gate, `${copy.id}.localhost`)
    assert.equal(said.status, 200)
    const live = await tab(gate, `${copy.id}.localhost`)
    await until(() => live.connected, 'the live connection')
  }
})

test('an address starts nothing until somebody opens it', async (t) => {
  const dir = project(join(tempFolder(t), 'cart'))
  const gate = await gateFor(t)
  const copy = await up(gate, dir)
  assert.equal((await stateOf(gate, copy.id)).state, 'asleep')
  assert.throws(() => events(dir))
  const said = await get(gate, 'cart.shop.localhost', '/hello?x=1')
  assert.equal(said.status, 200)
  assert.deepEqual(said.headers['set-cookie'], ['a=1', 'b=2'])
  const { headers, url } = said.json()
  assert.equal(url, '/hello?x=1')
  assert.equal(headers.host, `cart.shop.localhost:${gate.port}`)
  assert.equal(headers['x-forwarded-host'], headers.host)
  const now = await stateOf(gate, copy.id)
  assert.equal(now.state, 'awake')
  assert.ok(now.memory > 0)
})

test('a body reaches the copy and a tenant address reaches the same copy', async (t) => {
  const gate = await gateFor(t)
  await up(gate, project(join(tempFolder(t), 'cart')))
  const said = await get(gate, 'acme.cart.shop.localhost', '/', { method: 'POST', body: 'x'.repeat(200_000) })
  assert.equal(said.json().body.length, 200_000)
})

test('a redirect stays at the address of the copy', async (t) => {
  const gate = await gateFor(t)
  await up(gate, project(join(tempFolder(t), 'cart')))
  const to = async (where) => (await get(gate, 'cart.shop.localhost', `/to?${encodeURIComponent(where)}`)).headers.location
  const address = `http://cart.shop.localhost:${gate.port}`
  assert.equal(await to('http://localhost:PORT/login?next=1'), `${address}/login?next=1`)
  assert.equal(await to('http://127.0.0.1:PORT'), address)
  assert.equal(await to('/login'), '/login')
  assert.match(await to('http://localhost:PORT1/other'), /^http:\/\/localhost:\d+\/other$/)
  assert.match(await to('https://example.com/?back=http://localhost:PORT/'), /^https:\/\/example\.com\/\?back=http:\/\/localhost:\d+\/$/)
})

test('the copy does not see the variables of who started the gate', async (t) => {
  process.env.ODS_TEST_SECRET = 'do not pass'
  t.after(() => { delete process.env.ODS_TEST_SECRET })
  const gate = await gateFor(t)
  await up(gate, project(join(tempFolder(t), 'cart'), { plan: { env: { APP_URL: '{url}', OWN_PORT: '{port}' } } }))
  const { env } = (await get(gate, 'cart.shop.localhost')).json()
  assert.equal(env.ODS_TEST_SECRET, undefined)
  assert.equal(env.APP_URL, `http://cart.shop.localhost:${gate.port}`)
  assert.equal(env.OWN_PORT, env.PORT)
})

test('copies open one at a time', async (t) => {
  const root = tempFolder(t)
  const gate = await gateFor(t)
  const dirs = ['a', 'b', 'c'].map((name) => project(join(root, name), { plan: { env: { WAIT: '250' } } }))
  for (const dir of dirs) await up(gate, dir)
  await Promise.all(['a', 'b', 'c'].map((name) => get(gate, `${name}.shop.localhost`)))
  const turns = dirs.map((dir) => ({ start: events(dir)[0].at, answer: events(dir)[1].at })).sort((x, y) => x.start - y.start)
  assert.ok(turns[1].start >= turns[0].answer, 'the second waited for the first answer')
  assert.ok(turns[2].start >= turns[1].answer, 'the third waited for the second answer')
})

test('somebody who gives up does not hold the line', async (t) => {
  const root = tempFolder(t)
  const gate = await gateFor(t)
  await up(gate, project(join(root, 'a')))
  await up(gate, project(join(root, 'b')))
  const early = await tab(gate, 'a.shop.localhost', '/')
  early.socket.destroy()
  const socketGone = get(gate, 'a.shop.localhost', '/slow')
  await wait(30)
  const said = await get(gate, 'b.shop.localhost')
  assert.equal(said.status, 200)
  await socketGone
})

test('a quiet copy sleeps, gives everything back and opens again', async (t) => {
  const gate = await gateFor(t, { sleepAfterMinutes: 0.4 * SECOND })
  const copy = await up(gate, project(join(tempFolder(t), 'cart')))
  const first = (await get(gate, 'cart.shop.localhost')).json().pid
  await until(async () => (await stateOf(gate, copy.id)).state === 'asleep', 'the copy sleeps')
  assert.equal(isAlive(first), false)
  const second = (await get(gate, 'cart.shop.localhost')).json().pid
  assert.notEqual(second, first)
})

test('a long answer is never cut by sleep', async (t) => {
  const gate = await gateFor(t, { sleepAfterMinutes: 0.2 * SECOND })
  await up(gate, project(join(tempFolder(t), 'cart')))
  const said = await get(gate, 'cart.shop.localhost', '/slow')
  assert.equal(said.status, 200)
})

test('an open page keeps the copy awake longer, stays still while it sleeps and is told to come back', async (t) => {
  const gate = await gateFor(t, { sleepAfterMinutes: 0.2 * SECOND, sleepWithTabMinutes: 1.2 * SECOND })
  const copy = await up(gate, project(join(tempFolder(t), 'cart')))
  await get(gate, 'cart.shop.localhost')
  const open = await tab(gate, 'cart.shop.localhost')
  await until(() => open.connected, 'the page connects')
  await wait(600)
  assert.equal((await stateOf(gate, copy.id)).state, 'awake')
  await until(async () => (await stateOf(gate, copy.id)).state === 'asleep', 'the copy sleeps')
  await wait(300)
  assert.equal(open.closed, false)
  assert.equal((await stateOf(gate, copy.id)).state, 'asleep')
  await get(gate, 'cart.shop.localhost')
  await until(() => open.closed, 'the page is told to come back')
})

test('a forgotten page does not wake a sleeping copy', async (t) => {
  const gate = await gateFor(t)
  const copy = await up(gate, project(join(tempFolder(t), 'cart')))
  const live = await tab(gate, 'cart.shop.localhost')
  const underBasePath = await tab(gate, 'cart.shop.localhost', '/shop-v2/_next/hmr?id=1')
  const ofTheApp = await tab(gate, 'cart.shop.localhost', '/chat?from=/_next/hmr')
  const ofVite = await tab(gate, 'cart.shop.localhost', '/?token=1', { 'sec-websocket-protocol': 'vite-hmr, other' })
  const stream = get(gate, 'cart.shop.localhost', '/events', { headers: { accept: 'text/event-stream' } }).catch(() => 'cut')
  await wait(200)
  assert.equal((await stateOf(gate, copy.id)).state, 'asleep')
  assert.equal(live.closed, false)
  assert.equal(underBasePath.closed, false)
  assert.equal(ofTheApp.closed, true)
  assert.equal(live.headers['sec-websocket-accept'], 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=')
  assert.equal(live.headers['sec-websocket-protocol'], undefined)
  assert.equal(ofVite.headers['sec-websocket-protocol'], 'vite-hmr')
  await get(gate, 'cart.shop.localhost')
  await until(() => live.closed && underBasePath.closed, 'the page is told to come back')
  assert.equal(await stream, 'cut')
})

test('closing the gate lets every page go', async (t) => {
  const gate = await gateFor(t)
  await up(gate, project(join(tempFolder(t), 'cart')))
  const waiting = await tab(gate, 'cart.shop.localhost')
  await get(gate, 'cart.shop.localhost')
  const open = await tab(gate, 'cart.shop.localhost')
  await until(() => open.connected, 'the page connects')
  await gate.close()
  await until(() => open.closed && waiting.closed, 'the pages are let go')
})

test('live messages go both ways', async (t) => {
  const gate = await gateFor(t)
  await up(gate, project(join(tempFolder(t), 'cart')))
  await get(gate, 'cart.shop.localhost')
  const open = await tab(gate, 'cart.shop.localhost')
  await until(() => open.connected, 'the page connects')
  open.socket.write('ping')
  await until(() => open.got === 'ping', 'the echo')
})

test('when there is no room the copy that nobody uses for longest sleeps', async (t) => {
  const root = tempFolder(t)
  const gate = await gateFor(t, { mostAwake: 2 })
  for (const name of ['a', 'b', 'c']) await up(gate, project(join(root, name)))
  await get(gate, 'a.shop.localhost')
  await wait(5)
  await get(gate, 'b.shop.localhost')
  await wait(5)
  await get(gate, 'a.shop.localhost')
  await get(gate, 'c.shop.localhost')
  const states = Object.fromEntries((await call('list', {}, gate.at)).map((one) => [one.id, one.state]))
  assert.deepEqual(states, { 'a.shop': 'awake', 'b.shop': 'asleep', 'c.shop': 'awake' })
})

test('a copy that does not start says why, and the page cannot run what the log says', async (t) => {
  const gate = await gateFor(t)
  await up(gate, project(join(tempFolder(t), 'cart'), { plan: { env: { FALL: '1' } } }))
  const asPage = await get(gate, 'cart.shop.localhost', '/', { headers: { accept: 'text/html' } })
  assert.equal(asPage.status, 502)
  assert.match(asPage.text, /left with code 3/)
  assert.match(asPage.text, /boom &lt;b&gt;1/)
  assert.doesNotMatch(asPage.text, /<b>1/)
  assert.match((await get(gate, 'cart.shop.localhost')).text, /boom <b>1/)
})

test('a server that never opens its port can be closed, and the next in line opens', async (t) => {
  const root = tempFolder(t)
  const gate = await gateFor(t)
  const stuck = await up(gate, project(join(root, 'stuck'), { plan: { command: "exec node -e 'setInterval(() => {}, 1000)'" } }))
  await up(gate, project(join(root, 'cart')))
  const first = get(gate, 'stuck.shop.localhost')
  await until(async () => (await stateOf(gate, stuck.id)).state === 'opening', 'the stuck copy is opening')
  const second = get(gate, 'cart.shop.localhost')
  await call('sleep', { id: stuck.id }, gate.at)
  assert.equal((await stateOf(gate, stuck.id)).state, 'asleep')
  assert.match((await first).text, /closed before it opened/)
  assert.equal((await second).status, 200)
})

test('a copy that falls opens again on the next visit', async (t) => {
  const gate = await gateFor(t)
  const copy = await up(gate, project(join(tempFolder(t), 'cart')))
  assert.equal((await get(gate, 'cart.shop.localhost', '/fall')).status, 502)
  await until(async () => (await stateOf(gate, copy.id)).trouble === 'left with code 4', 'the reason is kept')
  assert.equal((await get(gate, 'cart.shop.localhost')).status, 200)
  assert.equal((await stateOf(gate, copy.id)).trouble, '')
})

test('a visit that was cut before any answer is asked again, a few times only', async (t) => {
  const gate = await gateFor(t)
  const dir = project(join(tempFolder(t), 'cart'))
  await up(gate, dir)
  assert.equal((await get(gate, 'cart.shop.localhost', '/cut')).status, 200)
  assert.equal((await get(gate, 'cart.shop.localhost', '/always-cut')).status, 502)
  assert.equal(readFileSync(join(dir, 'events.log'), 'utf8').match(/"cut"/g).length, 4)
  assert.equal((await get(gate, 'cart.shop.localhost', '/always-cut', { method: 'POST', body: 'once' })).status, 502)
  assert.equal(readFileSync(join(dir, 'events.log'), 'utf8').match(/"cut"/g).length, 5)
})

test('a command installed above the folder is found', async (t) => {
  const root = tempFolder(t)
  const dir = project(join(root, 'apps/cart'), { plan: { command: 'exec serve-it' } })
  mkdirSync(join(root, 'node_modules/.bin'), { recursive: true })
  writeFileSync(join(root, 'node_modules/.bin/serve-it'), '#!/bin/sh\nexec node server.mjs\n', { mode: 0o755 })
  const gate = await gateFor(t)
  await up(gate, dir)
  assert.equal((await get(gate, 'cart.shop.localhost')).status, 200)
})

test('helpers open before the server and leave with it', async (t) => {
  const gate = await gateFor(t)
  const copy = await up(gate, project(join(tempFolder(t), 'cart'), { plan: { services: { api: 'exec node server.mjs' }, env: { API_URL: '{api.url}', LISTEN: '127.0.0.1' } } }))
  const { env } = (await get(gate, 'cart.shop.localhost')).json()
  const helper = await (await fetch(env.API_URL)).json()
  assert.notEqual(helper.env.PORT, env.PORT)
  await call('sleep', { id: copy.id }, gate.at)
  assert.equal(isAlive(helper.pid), false)
})

test('an address from outside learns nothing', async (t) => {
  const gate = await gateFor(t)
  await up(gate, project(join(tempFolder(t), 'cart')))
  for (const host of ['evil.example', 'cart.shop.localhost.evil.example', '127.0.0.1']) {
    const said = await get(gate, host)
    assert.equal(said.status, 404)
    assert.doesNotMatch(said.text, /cart/)
  }
  assert.match((await get(gate, 'localhost')).text, /cart\.shop/)
})

test('a removed folder loses its address', async (t) => {
  const { rmSync } = await import('node:fs')
  const dir = project(join(tempFolder(t), 'cart'))
  const gate = await gateFor(t)
  await up(gate, dir)
  const { pid } = (await get(gate, 'cart.shop.localhost')).json()
  rmSync(dir, { recursive: true })
  await until(async () => !(await call('list', {}, gate.at)).length, 'the copy is forgotten')
  await until(() => !isAlive(pid), 'the server is gone')
})
