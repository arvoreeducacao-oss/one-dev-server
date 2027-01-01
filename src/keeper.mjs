import { join } from 'node:path'
import { lastLines, readStart } from './project.mjs'
import { freePort, startServer } from './runner.mjs'

const LANE_MOST_MS = 90_000

const atMost = (ms, work) => {
  let timer
  return Promise.race([work, new Promise((done) => { timer = setTimeout(done, ms) })]).finally(() => clearTimeout(timer))
}

export const planOf = async (copy, url, sharedStart) => {
  const port = await freePort()
  const names = new Map()
  const spare = await Promise.all(Array.from({ length: 8 }, freePort))
  const portOf = (name) => names.get(name) || names.set(name, spare.find((one) => one !== port && ![...names.values()].includes(one))).get(name)
  const start = readStart(copy, { url, port, portOf })
  if (!copy.shared) return { ...start, cwd: copy.dir, port }
  const { run, spec } = sharedStart(copy, { port })
  return { ...start, run: [start.node, ...run], env: { ...start.env, ONE_DEV_SERVER_SHARED: spec }, cwd: copy.dir, port }
}

export const createKeeper = ({ settings, logs, urlOf, start = startServer, plan = planOf, now = Date.now, tell = () => {} }) => {
  const seats = new Map()
  let lane = Promise.resolve()

  const seatOf = (copy) => {
    if (!seats.has(copy.id)) seats.set(copy.id, { state: 'asleep', server: null, coming: null, cancel: null, leaving: null, first: null, usedAt: 0, busy: 0, tabs: new Set(), held: new Set(), trouble: '' })
    return Object.assign(seats.get(copy.id), { copy })
  }

  const logOf = (copy) => join(logs, `${copy.id}.log`)

  const letPagesGo = (seat) => {
    for (const letGo of [...seat.held]) letGo()
    seat.held.clear()
  }

  const touch = (seat) => { seat.usedAt = now() }

  const sleep = async (seat, why) => {
    if (seat.leaving) return seat.leaving
    if (seat.state !== 'awake') return
    const { server } = seat
    seat.state = 'leaving'
    seat.server = null
    seat.first?.resolve()
    for (const tab of [...seat.tabs]) tab.hold()
    tell(`${seat.copy.id} sleeps: ${why}`)
    seat.leaving = server.stop().finally(() => {
      seat.leaving = null
      seat.state = seat.coming ? 'waiting' : 'asleep'
    })
    return seat.leaving
  }

  const makeRoom = async () => {
    const awake = [...seats.values()].filter((one) => one.state === 'awake')
    if (awake.length < settings.mostAwake) return
    const [oldest] = awake.filter((one) => !one.busy).sort((a, b) => a.usedAt - b.usedAt)
    if (oldest) await sleep(oldest, 'another copy needs the room')
  }

  const open = async (seat, signal) => {
    try {
      await seat.leaving
      signal.throwIfAborted()
      await makeRoom()
      seat.state = 'opening'
      const server = await start({ ...(await plan(seat.copy, urlOf(seat.copy))), logPath: logOf(seat.copy), signal })
      Object.assign(seat, { server, state: 'awake', trouble: '', first: Promise.withResolvers() })
      touch(seat)
      server.left.then((why) => {
        if (seat.server !== server) return
        Object.assign(seat, { server: null, state: 'asleep', trouble: why })
        seat.first.resolve()
        for (const tab of [...seat.tabs]) tab.hold()
        tell(`${seat.copy.id} fell: ${why}`)
        void server.stop()
      })
      letPagesGo(seat)
      tell(`${seat.copy.id} is awake on port ${server.port}`)
      return server.port
    } catch (error) {
      Object.assign(seat, { state: 'asleep', trouble: error.message })
      tell(`${seat.copy.id} did not open: ${error.message}`)
      throw error
    }
  }

  const wake = (seat) => {
    touch(seat)
    if (seat.state === 'awake') return Promise.resolve(seat.server.port)
    if (seat.coming) return seat.coming
    if (seat.state === 'asleep') seat.state = 'waiting'
    const before = lane
    const { signal } = seat.cancel = new AbortController()
    const turn = before.then(() => open(seat, signal))
    seat.coming = turn.finally(() => { seat.coming = null })
    lane = before.then(() => atMost(LANE_MOST_MS, turn.then(() => seat.first.promise, () => {})))
    return seat.coming
  }

  const close = async (seat, why) => {
    seat.cancel?.abort(new Error('it was closed before it opened'))
    await seat.coming?.catch(() => {})
    await sleep(seat, why)
  }

  const sweep = () => Promise.all([...seats.values()].map((seat) => {
    if (seat.state !== 'awake' || seat.busy) return
    const most = (seat.tabs.size ? settings.sleepWithTabMinutes : settings.sleepAfterMinutes) * 60_000
    if (now() - seat.usedAt >= most) return sleep(seat, seat.tabs.size ? 'the page is open but still' : 'nobody is looking')
  }))

  const forget = async (id) => {
    const seat = seats.get(id)
    if (!seat) return
    await close(seat, 'the copy was forgotten')
    letPagesGo(seat)
    seats.delete(id)
  }

  const sleepAll = () => Promise.all([...seats.values()].map(async (seat) => {
    await close(seat, 'the gate is closing')
    letPagesGo(seat)
  }))

  return { seats, seatOf, wake, close, sweep, forget, sleepAll, touch, troubleOf: (seat) => ({ why: seat.trouble, log: lastLines(logOf(seat.copy)) }), logOf }
}
