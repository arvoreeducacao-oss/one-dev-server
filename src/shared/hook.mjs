import { AsyncLocalStorage } from 'node:async_hooks'
import { readdirSync, rmSync } from 'node:fs'
import { createServer, Server } from 'node:http'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import { EDITED, editNext } from './next-edits.mjs'
import { cleanWhenIdle } from './rest.mjs'
import { keepStyles } from './styles.mjs'

const MOVED_FOR_MS = 60_000
const ROUTE_MOST_MS = 20_000
const NOTICED_AFTER_MS = 50
const TURN_MS = 40
const NOTICED_WITHIN_MS = 320
const NOTICED_MOST_MS = 2000
const TURNS_OF_CALM = 5
const RESTS_MS = 300
const OPEN_MOST_MS = 30_000
const LAG_MS = 100
const OPENS_WITHIN_MS = 2000
const LATE_MOST_MS = 20_000
const QUIET_MOST_MS = 30_000
const ROUTE_GROUP = /^\(.*\)$/
const VERSION = /\/\.one-dev-server\/[^/]+\/v\/(.+)$/

const moved = new Map()
const reloaded = new Map()
const uses = new Map()
const edits = new Map()
const restyles = new Map()
const compiles = new Map()
const visits = new Map()
const changes = new Map()
const counted = new Set()
const pages = new Set()
let isBuilding = false
let startedAt = 0
let slowest = 0
const plain = (path) => path.split('/').filter((part) => part && !ROUTE_GROUP.test(part)).join('/')
const wait = (ms) => new Promise((done) => setTimeout(done, ms))

const filesIn = (dir, all = new Set()) => {
  for (const one of readdirSync(dir, { withFileTypes: true })) {
    if (one.isDirectory()) filesIn(join(dir, one.name), all)
    else all.add(join(dir, one.name))
  }
  return all
}

const envs = new Map()
const asking = new AsyncLocalStorage()
process.env = new Proxy(process.env, {
  get: (all, name) => asking.getStore()?.env[name] ?? all[name],
  has: (all, name) => name in all || name in (asking.getStore()?.env ?? {}),
  set: (all, name, value) => { all[name] = value; return true }
})
const noteVisit = (copy, response) => {
  if (!visits.has(copy)) visits.set(copy, { open: new Set(), endedAt: 0 })
  const visit = visits.get(copy)
  const one = { at: Date.now() }
  visit.open.add(one)
  response.once('close', () => { visit.open.delete(one); visit.endedAt = Date.now() })
}
const isVisited = (copy, at) => {
  const { open = [], endedAt = 0 } = visits.get(copy) ?? {}
  if (endedAt > at - RESTS_MS || [...open].some((one) => one.at > Date.now() - OPEN_MOST_MS)) return true
  return [...pages].some((page) => page.copy === copy && (page.waiting > 0 || Math.max(page.bornAt, page.readyAt) > at - RESTS_MS))
}
const { emit } = Server.prototype
Server.prototype.emit = function (name, ...rest) {
  const copy = ['request', 'upgrade'].includes(name) ? rest[0].headers['x-one-dev-copy'] : undefined
  if (copy && name === 'request' && !rest[0].url.includes('/_next/')) noteVisit(copy, rest[1])
  const env = envs.get(copy)
  return env ? asking.run({ copy, env }, () => emit.call(this, name, ...rest)) : emit.call(this, name, ...rest)
}

const writes = new Set()
const noteWrite = async (at, ...groups) => {
  const write = { at, noticedAt: 0, doneAt: 0, isStarted: false }
  for (const [all, keys] of groups) for (const key of keys) all.set(key, write)
  writes.add(write)
  const patience = Math.min(Math.max(2 * slowest, NOTICED_WITHIN_MS), NOTICED_MOST_MS)
  for (let waited = 0; waited < patience && !write.noticedAt; waited += TURN_MS) await wait(TURN_MS)
  if (write.noticedAt) return
  write.noticedAt = Date.now()
  if (!isBuilding) write.doneAt = write.noticedAt
}
const noteStart = () => {
  slowest *= 0.8
  for (const write of writes) {
    const lag = startedAt - write.at
    if (write.isStarted || lag > NOTICED_MOST_MS) { if (write.doneAt) writes.delete(write); continue }
    slowest = Math.max(slowest, lag)
    Object.assign(write, { noticedAt: startedAt + NOTICED_AFTER_MS, doneAt: 0, isStarted: true })
  }
}
const noteEnd = () => { for (const write of writes) if (write.noticedAt) write.doneAt ||= Date.now() }
const isRunning = (write, at) => Boolean(write) && !(write.doneAt && write.doneAt < at - RESTS_MS)
const isBusy = ({ near, own }, at) => near.some((copy) => isVisited(copy, at) || isRunning(edits.get(copy), at) || isRunning(restyles.get(copy), at)) || own.some((place) => isRunning(compiles.get(place), at))
const isUnseen = (all, copy, at = Date.now()) => all.has(copy) && !(all.get(copy).noticedAt && all.get(copy).noticedAt < at)
const isUnseenBy = (copy, at) => isUnseen(edits, copy, at) || isUnseen(restyles, copy, at)

const makeLate = (page) => {
  if (page.isLate) return
  page.isLate = true
  const since = Date.now()
  const look = () => {
    if (!pages.has(page)) return
    if (Date.now() - since < LATE_MOST_MS && (isBuilding || isUnseenBy(page.copy))) return setTimeout(look, 30).unref()
    page.isLate = false
    page.reload()
  }
  look()
}

const state = globalThis[Symbol.for('one-dev-server')] = {
  basePath: '',
  entries: () => new Map(),
  readRoutes: null,
  copyOfKey: (key) => {
    if (!key.startsWith('{')) return null
    const { type, page } = JSON.parse(key)
    return type === 'app' ? page.split('/')[1] || null : null
  },
  concerns: (copy, { filePath }) => {
    const [, version] = VERSION.exec(filePath) ?? []
    return copy === null || !version || !uses.has(copy) || uses.get(copy).has(version) || ![...uses.values()].some((all) => all.has(version))
  },
  asking: () => asking.getStore()?.copy,
  versionOf: (copy) => String((changes.get(null) ?? 0) + (copy ? changes.get(copy) ?? 0 : 0)),
  changed: (copy = null) => {
    if (counted.has(copy)) return
    counted.add(copy)
    changes.set(copy, (changes.get(copy) ?? 0) + 1)
  },
  renderedAs: (copy) => `${state.versionOf(copy)}@${Date.now()}`,
  isStale: (page, seen) => {
    const [version, at] = seen.split('@')
    const isOpening = at !== undefined && Date.now() - page.bornAt < OPENS_WITHIN_MS
    if (isOpening && isUnseenBy(page.copy, Number(at))) makeLate(page)
    return version !== state.versionOf(page.copy)
  },
  starts: () => {
    isBuilding = true
    startedAt = Date.now()
    noteStart()
  },
  settled: () => {
    isBuilding = false
    noteEnd()
    counted.clear()
  },
  opens: (copy, reload) => {
    const page = { copy, reload, bornAt: Date.now(), readyAt: 0, waiting: 0, isLate: false }
    pages.add(page)
    return page
  },
  closes: (page) => pages.delete(page),
  subscribes: async (page, first) => {
    page.waiting += 1
    try {
      return await first
    } finally {
      page.waiting -= 1
      page.readyAt = Date.now()
    }
  },
  reloaded: (copy) => reloaded.set(copy, Date.now()),
  hasMoved: (copy, page) => {
    const own = plain(page.replace(/\/(page|route)$/, ''))
    const since = Math.max(reloaded.get(copy) ?? 0, Date.now() - MOVED_FOR_MS)
    return (moved.get(copy) ?? []).some(([file, at]) => {
      const folder = plain(file.split('/').slice(0, -1).join('/'))
      return at > since && (own === folder || (!/(^|\/)page\.[a-z]+$/.test(file) && own.startsWith(`${folder}/`)))
    })
  },
  lookAgain: (dir, known) => {
    if (!dir) return
    const files = filesIn(dir)
    for (const path of known.keys()) if (path.startsWith(`${dir}/`) && !files.has(path)) known.delete(path)
    for (const path of files) if (!known.get(path)) known.set(path, { timestamp: 1, accuracy: 0 })
  }
}

const hasRoutesOf = (copy) => {
  for (const page of state.entries().keys()) if (page.startsWith(`/${copy}/`)) return true
  return false
}

const reloadWaiting = (copies, since) => {
  for (const page of pages) if (copies.includes(page.copy) && (page.waiting > 0 || page.readyAt > since)) makeLate(page)
}
const doors = {
  facts: async ({ copy, env, versions }) => {
    envs.set(copy, env)
    uses.set(copy, new Set(versions))
    while (isUnseen(edits, copy)) await wait(10)
    return { basePath: state.basePath }
  },
  uses: ({ copy, versions }) => { uses.set(copy, new Set(versions)) },
  edited: ({ copies, near, own, touched, from, to }) => {
    const isCrossed = Date.now() - to > LAG_MS || isBusy({ near, own }, from)
    void noteWrite(to, [edits, copies], [compiles, touched])
    reloadWaiting(copies, from)
    return { isCrossed }
  },
  restyled: ({ copies, near, own, touched, from, to }) => {
    const isCrossed = isBusy({ near, own }, from)
    void noteWrite(to, [restyles, copies], [compiles, touched])
    reloadWaiting(copies, from)
    return { isCrossed }
  },
  quiet: async ({ near, own }) => {
    for (let end = Date.now() + QUIET_MOST_MS, calm = 0; calm < TURNS_OF_CALM && Date.now() < end;) {
      await wait(TURN_MS)
      calm = isBusy({ near, own }, Date.now()) ? 0 : calm + 1
    }
  },
  moving: ({ copy, files }) => {
    const recent = (moved.get(copy) ?? []).filter(([, at]) => at > Date.now() - MOVED_FOR_MS)
    moved.set(copy, [...recent, ...files.map((file) => [file, Date.now()])])
  },
  routes: async ({ copy }) => {
    while (!state.readRoutes) await wait(20)
    await state.readRoutes()
    for (const end = Date.now() + ROUTE_MOST_MS; copy && !hasRoutesOf(copy) && Date.now() < end;) await wait(20)
    return { found: !copy || hasRoutesOf(copy) }
  }
}

const listen = (path) => {
  rmSync(path, { force: true })
  createServer(async (request, response) => {
    let text = ''
    for await (const piece of request) text += piece
    try {
      response.end(JSON.stringify(await doors[request.url.slice(1)](JSON.parse(text || '{}')) ?? {}))
    } catch (error) {
      response.writeHead(500).end(JSON.stringify({ error: error.message }))
    }
  }).listen(path).unref()
}

if (process.argv[1]?.includes('[turbopack-node]')) cleanWhenIdle({ forget: keepStyles(process.argv[1]).forget })

const endings = EDITED.map((file) => `/next/${file}`)

registerHooks({
  load: (url, context, next) => {
    const said = next(url, context)
    const at = endings.findIndex((ending) => url.endsWith(ending))
    if (at < 0) return said
    if (at === 0) listen(process.env.ONE_DEV_SERVER_LINK)
    return { ...said, source: editNext(EDITED[at], String(said.source)) }
  }
})
