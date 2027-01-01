import { AsyncLocalStorage } from 'node:async_hooks'
import { readdirSync, rmSync } from 'node:fs'
import { createServer, Server } from 'node:http'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import { EDITED, editNext } from './next-edits.mjs'

const MOVED_FOR_MS = 60_000
const ROUTE_MOST_MS = 20_000
const NOTICED_AFTER_MS = 250
const LATE_FOR_MS = 30_000
const ROUTE_GROUP = /^\(.*\)$/
const VERSION = /\/\.one-dev-server\/[^/]+\/v\/(.+)$/

const moved = new Map()
const reloaded = new Map()
const uses = new Map()
const edits = new Map()
const changes = new Map()
const counted = new Set()
let settledAt = 0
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
const { emit } = Server.prototype
Server.prototype.emit = function (name, ...rest) {
  const copy = ['request', 'upgrade'].includes(name) ? rest[0].headers['x-one-dev-copy'] : undefined
  const env = envs.get(copy)
  return env ? asking.run({ copy, env }, () => emit.call(this, name, ...rest)) : emit.call(this, name, ...rest)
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
  settled: () => { counted.clear(); settledAt = Date.now() },
  isBehind: (copy) => (edits.get(copy) ?? 0) > settledAt - NOTICED_AFTER_MS,
  isLate: (at) => at > Date.now() - LATE_FOR_MS,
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

const doors = {
  facts: ({ copy, env, versions }) => {
    envs.set(copy, env)
    uses.set(copy, new Set(versions))
    return { basePath: state.basePath }
  },
  uses: ({ copy, versions }) => { uses.set(copy, new Set(versions)) },
  edited: ({ copy, at }) => { edits.set(copy, at) },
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
