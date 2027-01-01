import { execFile, spawn } from 'node:child_process'
import { closeSync, openSync, statSync, writeSync } from 'node:fs'
import { connect, createServer } from 'node:net'

const LOG_MOST = 5 * 1024 * 1024
const START_MOST_MS = 180_000
const LEAVE_MOST_MS = 6000

const wait = (ms) => new Promise((done) => setTimeout(done, ms))

export const freePort = () => new Promise((done, fail) => {
  const probe = createServer()
  probe.once('error', fail)
  probe.listen(0, () => {
    const { port } = probe.address()
    probe.close(() => done(port))
  })
})

const LOOPBACKS = [{ address: '127.0.0.1', family: 4 }, { address: '::1', family: 6 }]

export const LOOPBACK = { host: 'localhost', autoSelectFamily: true, lookup: (name, options, done) => done(null, LOOPBACKS) }

const answers = (port) => new Promise((done) => {
  const socket = connect({ ...LOOPBACK, port })
  const say = (yes) => { socket.destroy(); done(yes) }
  socket.once('connect', () => say(true))
  socket.once('error', () => say(false))
  socket.setTimeout(1000, () => say(false))
})

const openLog = (path) => {
  let size = 0
  try { size = statSync(path).size } catch {}
  return openSync(path, size > LOG_MOST ? 'w' : 'a', 0o600)
}

const tellGroup = (pid, name) => {
  try { process.kill(-pid, name); return true } catch { return false }
}

const spawnGroup = ({ run, cwd, env, log }) => {
  const child = spawn(run[0], run.slice(1), { cwd, env, detached: true, stdio: ['ignore', log, log] })
  const left = new Promise((done) => {
    child.once('error', (error) => done(error.message))
    child.once('exit', (code, by) => done(by ? `stopped by ${by}` : `left with code ${code}`))
  })
  return { child, left }
}

const untilItAnswers = async (one, port, what, signal) => {
  let gone = ''
  one.left.then((why) => { gone = why })
  for (const end = Date.now() + START_MOST_MS; Date.now() < end;) {
    signal?.throwIfAborted()
    if (gone) throw new Error(`${what} ${gone}`)
    if (await answers(port)) return
    await wait(60)
  }
  throw new Error(`${what} did not open port ${port} in ${START_MOST_MS / 1000} seconds`)
}

const stopGroup = async ({ child }) => {
  if (!child.pid || !tellGroup(child.pid, 'SIGTERM')) return
  for (const end = Date.now() + LEAVE_MOST_MS; Date.now() < end;) {
    await wait(50)
    if (!tellGroup(child.pid, 0)) return
  }
  tellGroup(child.pid, 'SIGKILL')
}

const untilItEnds = async (one, signal) => {
  const why = await Promise.race([one.left, new Promise((_, fail) => signal?.addEventListener('abort', () => fail(signal.reason), { once: true }))])
  if (why !== 'left with code 0') throw new Error(`the setup ${why}`)
}

const startHelpers = async ({ helpers, env, cwd, log, groups, signal }) => {
  for (const helper of helpers) {
    const one = spawnGroup({ run: helper.run, cwd, env: { ...env, PORT: String(helper.port) }, log })
    groups.push(one)
    await untilItAnswers(one, helper.port, helper.name, signal)
  }
}

export const startServices = async ({ helpers, env, cwd, logPath }) => {
  const log = openLog(logPath)
  const groups = []
  const stop = () => Promise.all(groups.map(stopGroup))
  try {
    await startHelpers({ helpers, env, cwd, log, groups })
    return { stop, left: Promise.race(groups.map((one) => one.left)), pids: groups.map((one) => one.child.pid) }
  } catch (error) {
    await stop()
    throw error
  } finally {
    closeSync(log)
  }
}

export const startServer = async ({ run, setup, helpers, env, cwd, port, logPath, signal }) => {
  const log = openLog(logPath)
  writeSync(log, `\n[one-dev-server] ${new Date().toISOString()} starting on port ${port}\n`)
  const groups = []
  const stop = () => Promise.all(groups.map(stopGroup))
  try {
    if (setup) {
      const first = spawnGroup({ run: setup.run, cwd, env: setup.env ?? env, log })
      groups.push(first)
      await untilItEnds(first, signal)
      groups.pop()
    }
    await startHelpers({ helpers, env, cwd, log, groups, signal })
    const main = spawnGroup({ run, cwd, env, log })
    groups.push(main)
    await untilItAnswers(main, port, 'the server', signal)
    return { port, stop, left: main.left, pids: groups.map((one) => one.child.pid) }
  } catch (error) {
    await stop()
    throw error
  } finally {
    closeSync(log)
  }
}

export const memoryOf = (groups) => new Promise((done) => {
  execFile('ps', ['-axo', 'pgid=,rss='], { maxBuffer: 16 * 1024 * 1024 }, (error, out) => {
    const sums = new Map()
    for (const line of error ? [] : out.split('\n')) {
      const [group, size] = line.trim().split(/\s+/).map(Number)
      sums.set(group, (sums.get(group) || 0) + (size || 0) * 1024)
    }
    done(groups.map((pids) => pids.reduce((sum, pid) => sum + (sums.get(pid) || 0), 0)))
  })
})
