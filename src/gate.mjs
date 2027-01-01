import { existsSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { createFront } from './front.mjs'
import { createKeeper, planOf } from './keeper.mjs'
import { endOrphans, writeRunning } from './orphans.mjs'
import { makePlaces, places, readJson, readSettings, writeJson } from './places.mjs'
import { readCopy } from './project.mjs'
import { memoryOf } from './runner.mjs'
import { createUnits } from './shared/units.mjs'

export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

const listen = (server, ...where) => new Promise((done, fail) => {
  server.once('error', fail)
  server.listen(...where, () => { server.off('error', fail); done() })
})

const bodyOf = async (request) => {
  let text = ''
  for await (const piece of request) text += piece
  return text ? JSON.parse(text) : {}
}

export const openGate = async ({ at = places(), settings = readSettings(at.settings), tell = console.log, sweepEvery = 10_000 } = {}) => {
  makePlaces(at)
  const copies = new Map(readJson(at.copies, []).map((copy) => [copy.id, copy]))
  const save = () => writeJson(at.copies, [...copies.values()])
  const urlOf = (copy) => `http://${copy.id}.localhost:${settings.port}`

  const note = (line) => {
    tell(`${new Date().toISOString()} ${line}`)
    writeRunning(at.running, [...keeper.seats.values()].flatMap((seat) => seat.server?.pids || []))
  }
  const units = createUnits({ root: at.root, copies, leaveAfterMinutes: settings.leaveAfterMinutes, tell: note })
  const addressOf = (unit) => urlOf(unit.shared ? [...copies.values()].find((one) => one.dir === unit.dir) ?? { id: `${unit.shared.first.name}.${unit.project}` } : unit)
  const keeper = createKeeper({ settings, logs: at.logs, urlOf: addressOf, plan: (copy, url) => planOf(copy, url, units.startOf), tell: note })
  const seatOf = (copy) => keeper.seatOf(units.unitOf(copy))

  const copyOf = (host) => {
    const [, labels] = /^(.+)\.localhost(?::\d+)?$/i.exec(host || '') || []
    return labels ? copies.get(labels.toLowerCase().split('.').slice(-2).join('.')) : undefined
  }

  const add = ({ from, name, node }) => {
    const found = readCopy(from, { name })
    const same = [...copies.values()].find((one) => one.dir === found.dir && one.project === found.project && (!name || one.name === found.name))
    if (same) return Object.assign(same, { node })
    const taken = (id) => copies.has(id) && copies.get(id).dir !== found.dir && existsSync(copies.get(id).dir)
    let copy = found
    for (let count = 2; taken(copy.id); count += 1) copy = { ...found, name: `${found.name}-${count}`, id: `${found.name}-${count}.${found.project}` }
    copies.set(copy.id, { ...copy, node })
    return copies.get(copy.id)
  }

  const find = ({ id, from }) => {
    if (id) {
      const whole = copies.get(id)
      const named = [...copies.values()].filter((one) => one.name === id)
      if (whole || named.length === 1) return whole || named[0]
      throw new Error(named.length ? `${id} is in more than one project: ${named.map((one) => one.id).join(', ')}` : `there is no copy named ${id}`)
    }
    const { dir } = readCopy(from)
    const here = [...copies.values()].find((one) => one.dir === dir)
    if (!here) throw new Error(`${dir} has no address yet. Run: one-dev-server up`)
    return here
  }

  const forget = async (copy) => {
    copies.delete(copy.id)
    save()
    await keeper.forget(copy.id)
    for (const [id, seat] of keeper.seats) {
      if (!seat.copy.shared) continue
      await units.leave(seat, copy.name)
      if (!units.dependsOn(seat.copy, copy.dir) && seat.server?.copies?.size !== 0) continue
      units.forget(id)
      await keeper.forget(id)
    }
  }

  const sleep = async (copy) => {
    const seat = seatOf(copy)
    if (seat.copy.shared && seat.server?.copies?.size > 1) return units.leave(seat, copy.name)
    await keeper.close(seat, 'asked by a person')
  }

  const list = async () => {
    const all = [...copies.values()].map((copy) => ({ copy, seat: seatOf(copy) }))
    const sizes = await memoryOf(all.map(({ seat }) => seat.server?.pids || []))
    return all.map(({ copy, seat }, one) => {
      const unit = seat.copy
      const isIn = !unit.shared || seat.server?.copies?.has(copy.name)
      return {
        id: copy.id, url: urlOf(copy), dir: copy.dir, state: isIn || seat.state !== 'awake' ? seat.state : 'asleep',
        tabs: [...seat.tabs].filter((tab) => !unit.shared || tab.copy === copy.name).length, memory: sizes[one], usedAt: seat.usedAt, trouble: seat.trouble, log: keeper.logOf(unit),
        server: unit.id, shared: !!unit.shared, copies: unit.shared ? seat.server?.copies?.size ?? 0 : 1, note: units.noteOf(copy)
      }
    })
  }

  const doors = {
    about: () => ({ version: VERSION, pid: process.pid, port: settings.port }),
    up: (said) => { const copy = add(said); save(); return { id: copy.id, url: urlOf(copy), dir: copy.dir } },
    list,
    sleep: async (said) => { const copy = find(said); await sleep(copy); return { id: copy.id } },
    remove: async (said) => { const copy = find(said); await forget(copy); return { id: copy.id } },
    log: (said) => { const copy = find(said); return { id: copy.id, path: keeper.logOf(seatOf(copy).copy) } },
    stop: ({ pid = process.pid }) => { if (pid === process.pid) setImmediate(close); return {} }
  }

  const control = createServer(async (request, response) => {
    const answer = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)) }
    try {
      const door = Object.hasOwn(doors, request.url.slice(1)) && doors[request.url.slice(1)]
      if (!door) return answer(404, { error: 'unknown request' })
      answer(200, await door(await bodyOf(request)))
    } catch (error) {
      answer(400, { error: error.message })
    }
  })

  const fronts = ['127.0.0.1', '::1'].map((host) => ({ host, server: createFront({ copyOf, copies: () => [...copies.values()], keeper, seatOf, units, urlOf }) }))
  await listen(fronts[0].server, settings.port, fronts[0].host)
  if (!settings.port) settings.port = fronts[0].server.address().port
  await listen(fronts[1].server, settings.port, fronts[1].host).catch((error) => {
    if (error.code !== 'EADDRNOTAVAIL' && error.code !== 'EAFNOSUPPORT') throw error
  })
  const ended = endOrphans(at.running)
  if (ended) tell(`ended ${ended} servers left by an older gate`)
  rmSync(at.door, { force: true })
  const mask = process.umask(0o177)
  await listen(control, at.door).finally(() => process.umask(mask))

  const sweeping = setInterval(() => {
    for (const copy of copies.values()) if (!existsSync(copy.dir)) void forget(copy)
    void units.sweep(keeper.seats.values())
    void keeper.sweep()
  }, sweepEvery)

  let closing = null
  const closed = Promise.withResolvers()
  function close() {
    closing ??= (async () => {
      clearInterval(sweeping)
      for (const { server } of fronts) server.close()
      await keeper.sleepAll()
      for (const { server } of fronts) server.closeAllConnections()
      control.close()
      rmSync(at.door, { force: true })
      closed.resolve()
    })()
    return closing
  }

  return { close, closed: closed.promise, port: settings.port, keeper, copies, seatOf }
}
