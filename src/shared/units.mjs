import { existsSync, readdirSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { request as ask } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readPorts } from '../keeper.mjs'
import { readStart } from '../project.mjs'
import { startServices } from '../runner.mjs'
import { createPlanner, FOLDER } from './plan.mjs'

const HOST = fileURLToPath(new URL('./host.mjs', import.meta.url))
const MINUTE = 60_000
const AGAIN_AFTER_MS = MINUTE / 2
const BROKEN_FOR_MS = 10 * MINUTE
const KEEP_FOLDERS_MS = 3 * 24 * 60 * MINUTE
const KEEP_FOLDERS = 2

const post = (socketPath, path, body) => new Promise((done, fail) => {
  const asked = ask({ socketPath, path, method: 'POST' }, async (said) => {
    try {
      let text = ''
      for await (const piece of said) text += piece
      const value = JSON.parse(text)
      if (said.statusCode === 200) done(value)
      else fail(Object.assign(new Error(value.error), { refused: true }))
    } catch (error) { fail(error) }
  })
  asked.once('error', fail)
  asked.end(JSON.stringify(body))
})

const tidy = async (base, inUse) => {
  const home = join(base, FOLDER)
  if (!existsSync(home)) return
  const old = readdirSync(home, { withFileTypes: true }).filter((one) => one.isDirectory() && !inUse.has(one.name))
    .map(({ name }) => ({ path: join(home, name), at: statSync(join(home, name, 'versions.json'), { throwIfNoEntry: false })?.mtimeMs ?? 0 }))
    .sort((one, other) => other.at - one.at)
  for (const [place, { path, at }] of old.entries()) if (place >= KEEP_FOLDERS || Date.now() - at > KEEP_FOLDERS_MS) await rm(path, { recursive: true, force: true }).catch(() => {})
}

export const createUnits = ({ root, copies, leaveAfterMinutes, urlOf, logOf, tell }) => {
  const planner = createPlanner()
  const units = new Map()
  const broken = new Map()
  const notes = new Map()

  const alone = (copy, why) => { notes.set(copy.id, why); return copy }

  const unitOf = (copy) => {
    const plan = planner.planOf(copy)
    if (!plan.key) return alone(copy, plan.why)
    const id = `${copy.project}@${plan.key}`
    for (const one of [id, `${id}/${copy.name}`]) {
      const trouble = broken.get(one)
      if (trouble && trouble.until > Date.now()) return alone(copy, trouble.why)
      broken.delete(one)
    }
    if (!units.has(id)) {
      const place = planner.baseOf(copy, plan, [...copies.values()].filter((one) => one.project === copy.project))
      if (place.why) {
        broken.set(id, { why: place.why, until: Date.now() + AGAIN_AFTER_MS })
        return alone(copy, place.why)
      }
      const shared = { ...place, key: plan.key, out: join(place.base, FOLDER, plan.key), door: join(root, `${plan.key}.door`), link: join(root, `${plan.key}.link`), first: { name: copy.name, dir: copy.dir } }
      units.set(id, { id, name: plan.key, project: copy.project, dir: place.source, node: plan.node, ports: new Map(), shared })
      void tidy(place.base, new Set([...units.values()].filter((one) => one.shared.base === place.base).map((one) => one.shared.key)))
    }
    notes.delete(copy.id)
    return units.get(id)
  }

  const ownOf = async (unit, { name, dir }, port) => {
    unit.ports.set(name, unit.ports.get(name) ?? await readPorts())
    return readStart({ dir, name, node: unit.node }, { url: urlOf({ id: `${name}.${unit.project}` }), port, portOf: unit.ports.get(name), base: unit.shared.base })
  }

  const planOf = async (unit) => {
    const port = (await readPorts())('')
    const { first, source } = unit.shared
    const { node, env } = await ownOf(unit, first, port)
    const { setup, modules } = await ownOf(unit, { ...first, dir: source }, port)
    return { run: [node, HOST], setup: setup && { ...setup, env: { ...env, ...modules } }, helpers: [], env: { ...env, ONE_DEV_SERVER_SHARED: JSON.stringify({ ...unit.shared, port }) }, cwd: source, port }
  }

  const startOwn = async (seat, copy) => {
    const { own, env, modules, helpers } = await ownOf(seat.copy, copy, seat.server.port)
    const services = helpers.length ? await startServices({ helpers, env: { ...env, ...modules }, cwd: copy.dir, logPath: logOf(seat.copy) }) : { stop: () => {}, pids: [] }
    return { own, services }
  }

  const giveUp = (unit, why, copy) => {
    broken.set(copy ? `${unit.id}/${copy.name}` : unit.id, { why, until: Date.now() + BROKEN_FOR_MS })
    if (!copy) units.delete(unit.id)
    tell(`${copy ? copy.id : unit.id} goes back to one server per copy: ${why}`)
  }

  let turn = 0
  const tabsOf = (seat, copy) => [...seat.tabs].filter((tab) => tab.copy === copy.name).length
  const tabsNow = (seat, copy) => ({ count: tabsOf(seat, copy), turn: turn += 1 })

  const endOwn = (start) => start.then(({ services }) => services.stop(), () => {})

  const enter = async (seat, copy) => {
    const { server } = seat
    if (!server.copies) {
      const { stop } = server
      Object.assign(server, { copies: new Map(), starts: new Map(), stop: () => Promise.all([stop(), ...[...server.starts.values()].map(endOwn)]) })
    }
    const { starts } = server
    if (!starts.has(copy.name)) {
      const start = startOwn(seat, copy)
      starts.set(copy.name, start)
      const drop = () => { if (starts.get(copy.name) === start) starts.delete(copy.name) }
      start.then(({ services }) => {
        server.pids.push(...services.pids)
        if (services.pids.length) tell(`${copy.id} has its own services`)
        services.left?.then(() => { drop(); return services.stop() })
      }, drop)
    }
    const { own } = await starts.get(copy.name).catch((error) => { throw Object.assign(error, { refused: true }) })
    const facts = await post(seat.copy.shared.door, '/enter', { name: copy.name, dir: copy.dir, env: own, ...tabsNow(seat, copy) })
    server.copies.set(copy.name, { id: copy.id, usedAt: Date.now() })
    return facts
  }

  const tellTabs = (seat, copy) => {
    const known = seat.server?.copies?.get(copy.name)
    if (!known) return
    known.usedAt = Date.now()
    post(seat.copy.shared.door, '/tabs', { name: copy.name, ...tabsNow(seat, copy) }).catch(() => {})
  }

  const leave = async (seat, name) => {
    const { server } = seat
    if (!server?.copies?.delete(name)) return
    const start = server.starts.get(name)
    server.starts.delete(name)
    if (start) await endOwn(start)
    await post(seat.copy.shared.door, '/leave', { name }).catch(() => {})
  }

  const sweep = (seats) => Promise.all([...seats].filter((seat) => seat.copy.shared && seat.server?.copies?.size > 1).flatMap((seat) => [...seat.server.copies]
    .filter(([name, { usedAt }]) => !tabsOf(seat, { name }) && Date.now() - usedAt > leaveAfterMinutes * MINUTE)
    .map(([name]) => leave(seat, name))))

  const dependsOn = (unit, dir) => unit.shared && [unit.shared.source, unit.shared.base].includes(dir)

  const forget = (id) => { units.delete(id) }

  return { unitOf, planOf, giveUp, enter, tellTabs, leave, sweep, dependsOn, forget, units, noteOf: (copy) => notes.get(copy.id) ?? '' }
}
