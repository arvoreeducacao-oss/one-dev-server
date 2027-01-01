import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { call } from '../src/client.mjs'
import { places } from '../src/places.mjs'
import { freePort } from '../src/runner.mjs'
import { atEnd, get, isAlive, project, tempFolder, until, wait } from './helpers.mjs'

const CLI = fileURLToPath(new URL('../src/cli.mjs', import.meta.url))

const setUp = async (t) => {
  const root = tempFolder(t)
  const home = join(root, 'home')
  const port = await freePort()
  mkdirSync(home)
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ port }))
  const ods = (cwd, ...args) => new Promise((done) => {
    execFile(process.execPath, [CLI, ...args], { cwd, env: { ...process.env, ONE_DEV_SERVER_HOME: home } }, (error, out, err) => done({ code: error?.code || 0, out: out.trim(), err: err.trim() }))
  })
  atEnd(t, { last: 0, ending: () => ods(root, 'stop') })
  return { root, home, port, ods }
}

test('up prints the address, ls shows it and stop closes everything', async (t) => {
  const { root, home, port, ods } = await setUp(t)
  const dir = project(join(root, 'cart'))
  const [one, two] = await Promise.all([ods(dir, 'up'), ods(dir, 'up')])
  assert.deepEqual([one.out, two.out], Array(2).fill(`http://cart.shop.localhost:${port}`))
  const { pid } = (await get({ port }, 'cart.shop.localhost')).json()
  const [shown] = JSON.parse((await ods(dir, 'ls', '--json')).out)
  assert.equal(shown.state, 'awake')
  assert.match((await ods(dir, 'ls')).out, /cart\.shop\s+awake\s+\d+ MB/)
  assert.match((await ods(dir, 'logs')).out, /starting on port/)
  assert.equal(statSync(join(home, 'gate.sock')).mode & 0o077, 0)
  await ods(dir, 'stop')
  assert.equal(isAlive(pid), false)
  assert.equal((await ods(dir, 'sleep')).code, 1)
})

test('a gate that was killed leaves nothing behind for the next one', async (t) => {
  const { root, home, port, ods } = await setUp(t)
  const dir = project(join(root, 'cart'))
  await ods(dir, 'up')
  const { pid } = (await get({ port }, 'cart.shop.localhost')).json()
  const { pid: gate } = await call('about', {}, places(home))
  process.kill(gate, 'SIGKILL')
  await until(() => !isAlive(gate), 'the gate is gone')
  assert.equal(isAlive(pid), true)
  await ods(dir, 'up')
  await until(() => !isAlive(pid), 'the server left behind is gone')
  assert.equal((await get({ port }, 'cart.shop.localhost')).status, 200)
})

const olderGate = async (t, home) => {
  let closing = false
  const gate = createServer((request, response) => {
    if (closing) {
      response.writeHead(200, { 'content-length': 100 })
      response.write('{')
      return setTimeout(() => response.destroy(), 20)
    }
    response.end(JSON.stringify({ version: '0.0.1', pid: 1 }))
    if (request.url !== '/stop') return
    closing = true
    setTimeout(() => { gate.close(); gate.closeAllConnections() }, 300)
  })
  gate.listen(places(home).door)
  await once(gate, 'listening')
  atEnd(t, { last: 0, ending: () => gate.close() })
}

test('an older gate gives its place to this one, even when many ask at once', async (t) => {
  const { root, home, port, ods } = await setUp(t)
  await olderGate(t, home)
  const names = ['cart', 'menu', 'desk', 'lamp']
  const said = await Promise.all(names.map((name) => ods(project(join(root, name)), 'up')))
  assert.deepEqual(said, names.map((name) => ({ code: 0, out: `http://${name}.shop.localhost:${port}`, err: '' })))
  assert.equal((await get({ port }, 'lamp.shop.localhost')).status, 200)
})

test('a gate closes only when it is the one that was asked', async (t) => {
  const { root, home, ods } = await setUp(t)
  await ods(project(join(root, 'cart')), 'up')
  const at = places(home)
  const { pid } = await call('about', {}, at)
  await call('stop', { pid: pid + 1 }, at)
  await wait(100)
  assert.equal((await call('about', {}, at)).pid, pid)
})

test('the gate belongs to nobody: it carries nothing of who opened it', async (t) => {
  process.env.ODS_WHO_OPENED = 'one-agent'
  t.after(() => { delete process.env.ODS_WHO_OPENED })
  const { root, home, ods } = await setUp(t)
  await ods(project(join(root, 'cart')), 'up')
  const { pid } = await call('about', {}, places(home))
  const seen = await new Promise((done) => execFile('ps', ['eww', '-o', 'command=', '-p', String(pid)], (_, out) => done(out)))
  assert.match(seen, /ONE_DEV_SERVER_HOME=/)
  assert.doesNotMatch(seen, /ODS_WHO_OPENED/)
})

test('the package brings nobody else\'s code and runs nothing when it is installed', () => {
  const pack = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies']) assert.equal(pack[field], undefined, field)
  for (const script of ['preinstall', 'install', 'postinstall', 'prepare']) assert.equal(pack.scripts[script], undefined, script)
})

test('a home too long for a socket is refused, never cut', () => {
  const long = join('/tmp', 'x'.repeat(100))
  assert.throws(() => places(long), /too long for a socket/)
  assert.equal(places('/tmp/short').door, '/tmp/short/gate.sock')
})

test('a folder that is not a project gets a clear answer', async (t) => {
  const { root, ods } = await setUp(t)
  mkdirSync(join(root, 'plain'))
  writeFileSync(join(root, 'plain/package.json'), JSON.stringify({ name: 'plain' }))
  const said = await ods(join(root, 'plain'), 'up')
  assert.equal(said.code, 1)
  assert.match(said.err, /oneDevServer/)
})

test('a port in use is said by name', async (t) => {
  const { root, home, port, ods } = await setUp(t)
  const { createServer } = await import('node:net')
  const other = createServer().listen(port, '127.0.0.1')
  t.after(() => other.close())
  const said = await ods(project(join(root, 'cart')), 'up')
  assert.equal(said.code, 1)
  assert.match(said.err, new RegExp(`port ${port} is already in use`))
  assert.match(readFileSync(join(home, 'gate.log'), 'utf8'), /already in use/)
})
