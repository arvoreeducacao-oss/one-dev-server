import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

const LOOK_EVERY_MS = 2000
const STILL_US = 40_000
const WORTH_US = 300_000

export const cleanWhenIdle = ({ every = LOOK_EVERY_MS, still = STILL_US, worth = WORTH_US, forget = () => false } = {}) => {
  setFlagsFromString('--expose-gc')
  const clean = runInNewContext('gc')
  let seen = process.cpuUsage()
  let worked = 0
  setInterval(() => {
    const { user, system } = process.cpuUsage(seen)
    seen = process.cpuUsage()
    if (user + system > still) { worked += user + system; return }
    const isLighter = forget()
    if (worked < worth && !isLighter) return
    worked = 0
    clean({ type: 'major', execution: 'sync', flavor: 'last-resort' })
    seen = process.cpuUsage()
  }, every).unref()
}
