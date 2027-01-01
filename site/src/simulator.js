import { anchors } from './scene.js'
import { blank, megabytes, NAMES, PORTS, clamp, ramp } from './story.js'

const AWAKE_MOST = 3
const QUIET = 10
const START = 1.5
const LEAVE = 0.6
const TRAVEL = 0.7
const MEMORY = 511

export const createSimulator = (tell) => {
  const copies = NAMES.map((name) => ({ name, state: 'asleep', memory: 0, page: 0, held: false, usedAt: 0, since: 0, trips: [] }))
  let now = 0
  let line = []

  const awake = () => copies.filter((one) => one.state === 'awake')
  const change = (one, state) => Object.assign(one, { state, since: now })
  const sleep = (one, why) => {
    change(one, 'leaving')
    one.held = one.page > 0
    tell(one.name, 'sleeps', why)
  }

  const open = (copy) => {
    const one = copies[copy]
    one.usedAt = now
    one.trips.push({ at: 0, back: 0 })
    if (one.state === 'awake' || line.includes(copy)) return
    line.push(copy)
  }

  const serveLine = () => {
    const [copy] = line
    if (copy === undefined) return
    const one = copies[copy]
    if (one.state === 'asleep') {
      const leaving = copies.some((other) => other.state === 'leaving')
      if (leaving) return
      if (awake().length >= AWAKE_MOST) {
        const [oldest] = awake().toSorted((a, b) => a.usedAt - b.usedAt)
        return sleep(oldest, 'room')
      }
      if (one.trips.every((trip) => trip.at < 0.6)) return
      return change(one, 'opening')
    }
    if (one.state === 'opening' && now - one.since >= START) {
      change(one, 'awake')
      one.usedAt = now
      one.held = false
      line = line.slice(1)
      tell(one.name, 'awake', PORTS[copy])
    }
  }

  const step = (seconds) => {
    const pass = Math.min(0.05, seconds)
    now += pass
    serveLine()
    for (const one of copies) {
      if (one.state === 'opening') one.memory = MEMORY * ramp(now - one.since, 0.1, START)
      if (one.state === 'awake') one.memory = MEMORY
      if (one.state === 'leaving') {
        one.memory = MEMORY * (1 - ramp(now - one.since, 0, LEAVE))
        if (now - one.since >= LEAVE) change(one, 'asleep')
      }
      for (const trip of one.trips) {
        if (trip.at < 0.6) trip.at = Math.min(0.6, trip.at + (pass / TRAVEL) * 0.6)
        else if (one.state === 'awake' && trip.at < 1) trip.at = Math.min(1, trip.at + (pass / TRAVEL) * 0.6)
        else if (trip.at >= 1) trip.back += pass / TRAVEL
      }
      if (one.trips.some((trip) => trip.back >= 1)) {
        one.page = 1
        one.usedAt = now
        one.trips = one.trips.filter((trip) => trip.back < 1)
      }
      if (one.state === 'awake' && !one.trips.length && now - one.usedAt >= QUIET) sleep(one, 'quiet')
    }
  }

  const draw = () => {
    const state = blank()
    copies.forEach((one, copy) => {
      const made = state.copies[copy]
      const on = one.state === 'awake'
      Object.assign(made, { memory: one.memory, page: one.page, near: one.page, far: on && one.page ? 1 : 0, held: one.held ? 1 : 0 })
      for (const trip of one.trips) state.packets.push({ copy, at: trip.at < 1 ? trip.at : 1 - trip.back, size: trip.at < 1 ? 1 : 0.72 })
      state.tags.push({ id: `pane-${copy}`, point: anchors.pane(copy), lines: [one.name], show: 1, side: 'pane' })
      state.tags.push({ id: `process-${copy}`, point: anchors.process(copy, one.memory), lines: [`next dev --port ${PORTS[copy]}`, megabytes(one.memory)], show: clamp(one.memory / 120), side: 'up' })
    })
    state.tags.push({ id: 'port', point: anchors.port(), lines: ['localhost:4400'], show: 1, side: 'up' })
    return state
  }

  return {
    open,
    step,
    draw,
    stateOf: (copy) => (line.includes(copy) && copies[copy].state === 'asleep' ? 'waiting' : copies[copy].state),
    still: () => !line.length && copies.every((one) => one.state === 'asleep' && !one.trips.length)
  }
}
