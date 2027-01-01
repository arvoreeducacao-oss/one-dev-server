import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir, totalmem } from 'node:os'
import { join } from 'node:path'

const GB = 1024 ** 3
const LONGEST_SOCKET = 103
const LONGEST_DOOR = '0123456789.door'
const KEPT = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'NODE_EXTRA_CA_CERTS']

export const cleanEnv = () => Object.fromEntries(KEPT.filter((key) => process.env[key]).map((key) => [key, process.env[key]]))

export const home = () => process.env.ONE_DEV_SERVER_HOME || join(homedir(), '.one-dev-server')

const doorIn = (root) => {
  const door = join(root, 'gate.sock')
  if (Buffer.byteLength(join(root, LONGEST_DOOR)) > LONGEST_SOCKET) throw new Error(`${root} is too long for a socket. Choose a shorter folder in ONE_DEV_SERVER_HOME`)
  return door
}

export const places = (root = home()) => ({
  root,
  copies: join(root, 'copies.json'),
  settings: join(root, 'settings.json'),
  door: doorIn(root),
  running: join(root, 'running.json'),
  gateLog: join(root, 'gate.log'),
  logs: join(root, 'logs')
})

export const makePlaces = (at = places()) => {
  mkdirSync(at.root, { recursive: true, mode: 0o700 })
  mkdirSync(at.logs, { recursive: true, mode: 0o700 })
  return at
}

export const readJson = (path, fallback) => {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return fallback }
}

export const writeJson = (path, value) => {
  const draft = `${path}.${process.pid}`
  writeFileSync(draft, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  renameSync(draft, path)
}

const number = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback)

export const readSettings = (path = places().settings) => {
  const said = readJson(path, {})
  return {
    port: number(said.port, 4400),
    sleepAfterMinutes: number(said.sleepAfterMinutes, 2),
    sleepWithTabMinutes: number(said.sleepWithTabMinutes, 10),
    leaveAfterMinutes: number(said.leaveAfterMinutes, 30),
    mostAwake: number(said.mostAwake, Math.min(8, Math.max(2, Math.floor(totalmem() / (4 * GB)))))
  }
}
