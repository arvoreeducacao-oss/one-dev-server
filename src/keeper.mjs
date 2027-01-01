import { join } from 'node:path'
import { lastLines, readStart } from './project.mjs'
import { freePort, startServer } from './runner.mjs'

const FIRST_ANSWER_MOST_MS = 120_000

const planOf = async (copy, url) => {
  const port = await freePort()
  const names = new Map()
  const spare = await Promise.all(Array.from({ length: 8 }, freePort))
  const portOf = (name) => names.get(name) || names.set(name, spare.find((one) => one !== port && ![...names.values()].includes(one))).get(name)
  return { ...readStart(copy, { url, port, portOf }), cwd: copy.dir, port }
}

export const createKeeper = ({ settings, logs, urlOf, start = startServer, plan = planOf, now = Date.now, tell = () => {} }) => {
  const seats = new Map()
  let lane = Promise.resolve()

  const seatOf = (copy) => {
    if (!seats.has(copy.id)) seats.set(copy.id, { state: 'asleep', server: null, coming: null, leaving: null, first: null, usedAt: 0, busy: 0, tabs: new Set(), held: new Set(), trouble: '' })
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

  const open = async (seat) => {
    await seat.leaving
    await makeRoom()
    seat.state = 'opening'
    try {
      const server = await start({ ...(await plan(seat.copy, urlOf(seat.copy))), logPath: logOf(seat.copy) })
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

  const firstAnswer = (seat) => {
    const timer = setTimeout(seat.first.resolve, FIRST_ANSWER_MOST_MS)
    return seat.first.promise.finally(() => clearTimeout(timer))
  }

  const wake = (seat) => {
    touch(seat)
    if (seat.state === 'awake') return Promise.resolve(seat.server.port)
    if (seat.coming) return seat.coming
    if (seat.state === 'asleep') seat.state = 'waiting'
    const turn = lane.then(() => open(seat))
    seat.coming = turn.finally(() => { seat.coming = null })
    lane = turn.then(() => firstAnswer(seat), () => {})
    return seat.coming
  }

  const sweep = () => Promise.all([...seats.values()].map((seat) => {
    if (seat.state !== 'awake' || seat.busy) return
    const most = (seat.tabs.size ? settings.sleepWithTabMinutes : settings.sleepAfterMinutes) * 60_000
    if (now() - seat.usedAt >= most) return sleep(seat, seat.tabs.size ? 'the page is open but still' : 'nobody is looking')
  }))

  const forget = async (id) => {
    const seat = seats.get(id)
    if (!seat) return
    await seat.coming?.catch(() => {})
    await sleep(seat, 'the copy was forgotten')
    letPagesGo(seat)
    seats.delete(id)
  }

  const sleepAll = () => Promise.all([...seats.values()].map(async (seat) => {
    await seat.coming?.catch(() => {})
    await sleep(seat, 'the gate is closing')
    letPagesGo(seat)
  }))

  return { seats, seatOf, wake, sleep, sweep, forget, sleepAll, touch, troubleOf: (seat) => ({ why: seat.trouble, log: lastLines(logOf(seat.copy)) }), logOf }
}
