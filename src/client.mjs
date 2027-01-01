import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { request } from 'node:http'
import { fileURLToPath } from 'node:url'
import { VERSION } from './gate.mjs'
import { cleanEnv, makePlaces, places } from './places.mjs'
import { lastLines } from './project.mjs'

const OPEN_MOST_MS = 10_000

const wait = (ms) => new Promise((done) => setTimeout(done, ms))

export const call = (door, body = {}, at = places()) => new Promise((done, fail) => {
  const asked = request({ socketPath: at.door, path: `/${door}`, method: 'POST' }, async (said) => {
    let text = ''
    for await (const piece of said) text += piece
    const value = JSON.parse(text)
    if (said.statusCode === 200) done(value)
    else fail(new Error(value.error))
  })
  asked.once('error', fail)
  asked.end(JSON.stringify(body))
})

const isClosed = (error) => ['ENOENT', 'ECONNREFUSED', 'ECONNRESET'].includes(error.code)

export const about = async (at) => {
  try { return await call('about', {}, at) } catch (error) { if (isClosed(error)) return null; throw error }
}

const isOlder = (one, other) => one.localeCompare(other, 'en', { numeric: true }) < 0

export const waitForClose = async (at) => {
  for (const end = Date.now() + OPEN_MOST_MS; Date.now() < end; await wait(50)) if (!await about(at)) return
  throw new Error('the gate did not close')
}

export const ensureGate = async (at = makePlaces()) => {
  const open = await about(at)
  if (open && !isOlder(open.version, VERSION)) return open
  if (open) {
    await call('stop', {}, at)
    await waitForClose(at)
  }
  const log = openSync(at.gateLog, 'a', 0o600)
  const child = spawn(process.execPath, [fileURLToPath(new URL('./gate-main.mjs', import.meta.url))], { cwd: at.root, env: { ...cleanEnv(), ONE_DEV_SERVER_HOME: at.root }, detached: true, stdio: ['ignore', log, log] })
  closeSync(log)
  let gone = false
  child.once('exit', () => { gone = true })
  child.unref()
  for (const end = Date.now() + OPEN_MOST_MS; Date.now() < end; await wait(50)) {
    const now = await about(at)
    if (now) return now
    if (gone && !await wait(300) && !await about(at)) break
  }
  throw new Error(`the gate did not open: ${lastLines(at.gateLog, 1)}`)
}
