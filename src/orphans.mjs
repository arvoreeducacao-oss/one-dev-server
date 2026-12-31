import { execFileSync } from 'node:child_process'
import { readJson, writeJson } from './places.mjs'

const bornAt = (pid) => {
  try { return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { return '' }
}

export const writeRunning = (path, pids) => {
  const known = new Map(readJson(path, []).map((one) => [one.pid, one.born]))
  writeJson(path, pids.map((pid) => ({ pid, born: known.get(pid) || bornAt(pid) })))
}

export const endOrphans = (path) => {
  const left = readJson(path, []).filter(({ pid, born }) => pid > 1 && born && bornAt(pid) === born)
  for (const { pid } of left) try { process.kill(-pid, 'SIGKILL') } catch {}
  writeJson(path, [])
  return left.length
}
