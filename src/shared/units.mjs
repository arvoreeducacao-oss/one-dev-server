import { existsSync, readdirSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { request as ask } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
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

export const createUnits = ({ root, copies, leaveAfterMinutes, tell }) => {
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
      units.set(id, { id, name: plan.key, project: copy.project, dir: place.source, node: copy.node, shared })
      void tidy(place.base, new Set([...units.values()].filter((one) => one.shared.base === place.base).map((one) => one.shared.key)))
    }
    notes.delete(copy.id)
    return units.get(id)
  }

  const startOf = (unit, { port }) => ({ run: [HOST], spec: JSON.stringify({ ...unit.shared, port }) })

  const giveUp = (unit, why, copy) => {
    broken.set(copy ? `${unit.id}/${copy.name}` : unit.id, { why, until: Date.now() + BROKEN_FOR_MS })
    if (!copy) units.delete(unit.id)
    tell(`${copy ? copy.id : unit.id} goes back to one server per copy: ${why}`)
  }

  const tabsOf = (seat, copy) => [...seat.tabs].filter((tab) => tab.copy === copy.name).length

  const enter = async (seat, copy) => {
    const { server } = seat
    server.copies ??= new Map()
    const facts = await post(seat.copy.shared.door, '/enter', { name: copy.name, dir: copy.dir, count: tabsOf(seat, copy) })
    server.copies.set(copy.name, { id: copy.id, usedAt: Date.now() })
    return facts
  }

  const tellTabs = (seat, copy) => {
    const known = seat.server?.copies?.get(copy.name)
    if (!known) return
    known.usedAt = Date.now()
    post(seat.copy.shared.door, '/tabs', { name: copy.name, count: tabsOf(seat, copy) }).catch(() => {})
  }

  const leave = async (seat, name) => {
    if (!seat.server?.copies?.delete(name)) return
    await post(seat.copy.shared.door, '/leave', { name }).catch(() => {})
  }

  const sweep = (seats) => Promise.all([...seats].filter((seat) => seat.copy.shared && seat.server?.copies?.size > 1).flatMap((seat) => [...seat.server.copies]
    .filter(([name, { usedAt }]) => !tabsOf(seat, { name }) && Date.now() - usedAt > leaveAfterMinutes * MINUTE)
    .map(([name]) => leave(seat, name))))

  const dependsOn = (unit, dir) => unit.shared && [unit.shared.source, unit.shared.base].includes(dir)

  const forget = (id) => { units.delete(id) }

  return { unitOf, startOf, giveUp, enter, tellTabs, leave, sweep, dependsOn, forget, units, noteOf: (copy) => notes.get(copy.id) ?? '' }
}
