import { anchors } from './scene.js'
import { blank, clamp, FIRST, hostTag, NAMES, PORTS, ramp, tag, TOGETHER } from './story.js'

const QUIET = 10
const START = 1.7
const JOIN = 0.35
const LEAVE = 0.6
const TRAVEL = 0.7
const FLASH = 1.4

export const createSimulator = (tell) => {
  const copies = NAMES.map((name) => ({ name, state: 'asleep', page: 0, held: false, usedAt: 0, since: 0, trips: [], edit: null }))
  const server = { state: 'off', since: 0, memory: 0, from: 0 }
  let now = 0

  const turn = (one, state) => Object.assign(one, { state, since: now })
  const waiting = (one) => one.trips.some((trip) => trip.at >= 0.6 && trip.at < 1)

  const open = (copy) => {
    const one = copies[copy]
    one.usedAt = now
    if (one.state !== 'awake') return void one.trips.push({ at: 0, back: 0 })
    if (one.edit) return
    one.edit = { file: 0, back: 0, flash: 0 }
    tell(one.name, 'edits')
  }

  const serve = () => {
    const asked = copies.filter((one) => one.state === 'asleep' && waiting(one))
    if (server.state === 'off' && asked.length) {
      turn(server, 'starting')
      turn(asked[0], 'opening')
      tell(asked[0].name, 'starts', PORTS[0])
    }
    if (server.state === 'starting' && now - server.since >= START) turn(server, 'on')
    if (server.state !== 'on') return
    for (const one of asked) {
      turn(one, 'joining')
      tell(one.name, 'joins')
    }
  }

  const follow = (one, pass) => {
    for (const trip of one.trips) {
      if (trip.at < 0.6) trip.at = Math.min(0.6, trip.at + (pass / TRAVEL) * 0.6)
      else if (one.state === 'awake' && trip.at < 1) trip.at = Math.min(1, trip.at + (pass / TRAVEL) * 0.6)
      else if (trip.at >= 1) trip.back += pass / TRAVEL
    }
    if (one.trips.some((trip) => trip.back >= 1)) {
      Object.assign(one, { page: 1, usedAt: now })
      one.trips = one.trips.filter((trip) => trip.back < 1)
    }
    if (!one.edit) return
    one.usedAt = now
    if (one.edit.file < 1) one.edit.file = Math.min(1, one.edit.file + pass / TRAVEL)
    else if (one.edit.back < 1) one.edit.back = Math.min(1, one.edit.back + pass / TRAVEL)
    else one.edit.flash += pass / FLASH
    if (one.edit.flash >= 1) one.edit = null
  }

  const step = (seconds) => {
    const pass = Math.min(0.05, seconds)
    now += pass
    serve()
    for (const one of copies) {
      if ((one.state === 'opening' && server.state === 'on') || (one.state === 'joining' && now - one.since >= JOIN)) Object.assign(turn(one, 'awake'), { usedAt: now, held: false })
      if (one.state === 'leaving' && now - one.since >= LEAVE) turn(one, 'asleep')
      follow(one, pass)
      if (one.state === 'awake' && !one.trips.length && now - one.usedAt >= QUIET) {
        Object.assign(turn(one, 'leaving'), { held: true })
        tell(one.name, 'leaves')
      }
    }
    const used = copies.filter((one) => ['opening', 'joining', 'awake'].includes(one.state)).length
    if (server.state === 'on' && !used && !copies.some(waiting)) {
      turn(server, 'leaving')
      tell('', 'stops')
    }
    if (server.state === 'starting') server.memory = FIRST * ramp(now - server.since, 0.1, START)
    if (server.state === 'on') server.memory += ((used > 1 ? TOGETHER : FIRST) - server.memory) * Math.min(1, pass * 6)
    if (server.state === 'leaving') {
      server.memory = TOGETHER * (1 - ramp(now - server.since, 0, LEAVE))
      if (now - server.since >= LEAVE) turn(server, 'off')
    }
  }

  const draw = () => {
    const state = blank()
    state.host.memory = server.memory
    copies.forEach((one, copy) => {
      const made = state.copies[copy]
      Object.assign(made, { page: one.page, near: one.page, serve: one.state === 'awake' && one.page ? 1 : 0, held: one.held ? 1 : 0 })
      for (const trip of one.trips) state.packets.push({ copy, shared: true, at: trip.at < 1 ? trip.at : 1 - trip.back, size: trip.at < 1 ? 1 : 0.72 })
      if (one.edit) {
        const { file, back, flash } = one.edit
        const end = 1 - ramp(flash, 0.5, 1)
        made.edit = ramp(file, 0, 0.2) * end
        made.flash = ramp(back, 0.85, 1) * end
        state.host.fresh = Math.max(state.host.fresh, ramp(file, 0.85, 1) * end)
        if (file < 1) state.packets.push({ copy, file: true, at: file, size: 0.9 })
        else if (back < 1) state.packets.push({ copy, shared: true, at: 1 - back, size: 0.72 })
      }
      state.tags.push(tag(`pane-${copy}`, anchors.pane(copy), [one.name], 1, 'pane'))
    })
    state.tags.push(tag('port', anchors.port(), ['127.0.0.1:4400'], 1), hostTag(server.memory, clamp(server.memory / 200)))
    return state
  }

  return {
    open,
    step,
    draw,
    stateOf: (copy) => (copies[copy].state === 'asleep' && copies[copy].trips.length ? 'waiting' : copies[copy].state),
    still: () => server.state === 'off' && copies.every((one) => one.state === 'asleep' && !one.trips.length && !one.edit)
  }
}
