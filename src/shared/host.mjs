import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request as ask } from 'node:http'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { readJson } from '../places.mjs'
import { createApp } from './app.mjs'
import { isForAll, readLayout, routeIn } from './layout.mjs'
import { cleanWhenIdle } from './rest.mjs'
import { createStore } from './store.mjs'
import { readTsconfig } from './tsconfig.mjs'
import { watchFolder } from './watch.mjs'

const FORMAT = 1
const CALM_MS = 25
const MANY = 200
const KEEP_AFTER_MS = 3000
const SWEEP_AFTER_MS = 120_000
const OPEN_MOST_MS = 90_000

const { source, main, base, root, next, options, out, port, door, link, first } = JSON.parse(process.env.ONE_DEV_SERVER_SHARED)
delete process.env.ONE_DEV_SERVER_SHARED

const tell = (line) => console.log(`[one-dev-server] ${line}`)
const memory = join(out, 'versions.json')
const before = readJson(memory, {})
if (before.format !== FORMAT) rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
writeFileSync(join(out, '..', '.gitignore'), '*\n')
for (const one of ['app', 'soon', 'public']) rmSync(join(out, one), { recursive: true, force: true })

const call = (path, body) => new Promise((done, fail) => {
  const asked = ask({ socketPath: link, path, method: 'POST' }, async (said) => {
    let text = ''
    for await (const piece of said) text += piece
    const value = JSON.parse(text)
    if (said.statusCode === 200) done(value)
    else fail(new Error(value.error))
  })
  asked.once('error', fail)
  asked.end(JSON.stringify(body))
})
const isClosed = (error) => ['ENOENT', 'ECONNREFUSED', 'ECONNRESET'].includes(error.code)
const callIfOpen = (path, body) => call(path, body).catch((error) => { if (!isClosed(error)) throw error })
const callWhenOpen = async (path, body) => {
  for (const end = Date.now() + OPEN_MOST_MS; ; await new Promise((done) => setTimeout(done, 30))) {
    try { return await call(path, body) } catch (error) { if (!isClosed(error) || Date.now() > end) throw error }
  }
}

const layout = readLayout(source)
const { aliases, settings, name: settingsName } = readTsconfig(source)
const routeOf = routeIn(layout.at)
const forAll = isForAll(layout.at)
Object.assign(layout, { isForAll: forAll, settingsName })
const beside = [layout.door, layout.client, layout.intl].filter(Boolean)

const store = createStore({
  out,
  base,
  aliases,
  routeOf,
  rootsOf: (names) => [...[...names].filter((path) => routeOf(path) !== null || forAll(path)), ...beside.filter((path) => names.has(path))],
  hints: new Map(before.versions),
  besideSources: () => app.folders,
  onMove: (copy, files) => callIfOpen('/moving', { copy, files })
})
const app = createApp({ out, source, main, root, layout, aliases, settings, store, options })

const copies = new Map()
let line = Promise.resolve()
const inLine = (work) => { const turn = line.then(work); line = turn.catch(() => {}); return turn }

let keeping
const keep = () => {
  clearTimeout(keeping)
  keeping = setTimeout(() => {
    writeFileSync(`${memory}.part`, JSON.stringify({ format: FORMAT, versions: [...store.versions] }))
    renameSync(`${memory}.part`, memory)
  }, KEEP_AFTER_MS)
}

const versionsIn = (name) => store.everyFileOf(name, beside).map(({ label, path }) => `${label}/${path}`)

const doubts = new Map()
const wroteAt = new Map()

const tellWrite = async (door, names, { near, own, touched }, began) => {
  const to = Date.now()
  for (const place of touched) wroteAt.set(place, to)
  return Boolean((await callIfOpen(door, { copies: names, near, own, touched, from: began, to }))?.isCrossed)
}

const addTo = (doubt, { styles, scans }) => {
  for (const place of styles) doubt.styles.add(place)
  for (const place of scans) doubt.scans.add(place)
}

const settle = async (name, doubt) => {
  while (doubt.styles.size + doubt.scans.size) {
    if (!store.copies.has(name)) break
    const { near, own } = store.nearby(name)
    const last = () => own.map((place) => wroteAt.get(place)).join()
    const before = last()
    await callIfOpen('/quiet', { near, own })
    await inLine(async () => {
      if (!store.copies.has(name) || last() !== before) return
      const again = { styles: [...doubt.styles], scans: [...doubt.scans] }
      doubt.styles.clear()
      doubt.scans.clear()
      const began = Date.now()
      const names = store.styleAgain(name, again)
      if (await tellWrite('/restyled', names, store.takeWrite(name), began)) addTo(doubt, again)
    })
  }
  doubts.delete(name)
}

const doubtIn = (name, { styles, own: scans }) => {
  if (!styles.length && !scans.length) return
  if (doubts.has(name)) return addTo(doubts.get(name), { styles, scans })
  const doubt = { styles: new Set(styles), scans: new Set(scans) }
  doubts.set(name, doubt)
  settle(name, doubt).catch((error) => { doubts.delete(name); tell(error.message) })
}

const weave = async (copy) => {
  if (!copy.changed) return
  const now = store.copies.get(copy.name)
  const matters = (path) => now.files.has(path) || existsSync(join(copy.dir, path)) !== now.names.has(path)
  const paths = copy.changed === 'all' || !now ? undefined : [...copy.changed].filter(matters)
  copy.changed = null
  if (paths?.length === 0) return
  const began = Date.now()
  const said = await store.sync(copy.name, copy.dir, paths)
  if (said.written + said.moved + said.routes) {
    const wrote = store.takeWrite(copy.name)
    const isCrossed = await tellWrite('/edited', now ? [copy.name] : [], wrote, began)
    if (isCrossed || (now && said.written > 1)) doubtIn(copy.name, now ? wrote : { ...wrote, styles: [] })
  }
  const versions = versionsIn(copy.name)
  if (copy.versions !== versions.join()) {
    copy.versions = versions.join()
    await callIfOpen('/uses', { copy: copy.name, versions })
  }
  app.refresh(copy.name)
  if (!now || said.routes) await callIfOpen('/routes', { copy: copy.name })
  keep()
  tell(`${copy.name}: ${said.written} files written, ${said.moved} routes moved, ${Date.now() - began} ms`)
}

const weaveInLine = (copy) => inLine(() => weave(copy))

const noteChange = (copy, path) => {
  if (path === null || copy.changed === 'all' || copy.changed?.size > MANY) copy.changed = 'all'
  else copy.changed = (copy.changed ?? new Set()).add(path)
  if (copy.tabs) weaveSoon(copy)
}

const weaveSoon = (copy) => {
  clearTimeout(copy.soon)
  copy.soon = setTimeout(() => weaveInLine(copy).catch((error) => tell(`${copy.name}: ${error.message}`)), CALM_MS)
}

const leave = async (name) => {
  const copy = copies.get(name)
  if (!copy) return
  copies.delete(name)
  copy.unwatch()
  clearTimeout(copy.soon)
  if (!store.leave(name)) return
  await tellWrite('/edited', [], store.takeWrite(name), Date.now())
  app.close(name)
  await callIfOpen('/routes', {})
  tell(`${name} left`)
  keep()
}

const enter = async ({ name, dir }) => {
  if (copies.get(name)?.dir !== dir) {
    await inLine(() => leave(name))
    const copy = { name, dir, changed: 'all', tabs: 0, turn: 0, soon: null }
    copy.unwatch = watchFolder(dir, (path) => noteChange(copy, path))
    copies.set(name, copy)
  }
  const copy = copies.get(name)
  try {
    if (copy.changed) await weaveInLine(copy)
    else await line
  } catch (error) {
    await inLine(() => leave(name))
    throw error
  }
}

const tabs = ({ name, count, turn }) => {
  const copy = copies.get(name)
  if (!copy || turn < copy.turn) return
  Object.assign(copy, { tabs: count, turn })
  if (count && copy.changed) weaveSoon(copy)
}

const doors = {
  enter: async (said) => { await enter(said); tabs(said); return callWhenOpen('/facts', { copy: said.name, env: said.env, versions: versionsIn(said.name) }) },
  leave: async ({ name }) => { await inLine(() => leave(name)) },
  tabs
}

cleanWhenIdle()
await enter(first)
app.begin(first.name)

rmSync(door, { force: true })
createServer(async (request, response) => {
  try {
    let text = ''
    for await (const piece of request) text += piece
    const said = await doors[request.url.slice(1)](JSON.parse(text))
    response.end(JSON.stringify(said ?? {}))
  } catch (error) {
    response.writeHead(409).end(JSON.stringify({ error: error.message }))
  }
}).listen(door)

const woven = new RegExp(`(?:${out.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/|(?:\\./)?\\.one-dev-server/[^/\\s]+/|\\./)v/[^/\\s]+/`, 'g')
const hook = new URL('./hook.mjs', import.meta.url).href
const server = spawn(process.execPath, [join(next, 'dist/bin/next'), 'dev', '--hostname', 'localhost', '--port', String(port)], {
  cwd: out,
  env: { ...process.env, NEXT_IGNORE_INCORRECT_LOCKFILE: '1', ONE_DEV_SERVER_LINK: link, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import ${hook}`.trim() },
  stdio: ['ignore', 'pipe', 'pipe']
})
for (const stream of [server.stdout, server.stderr]) createInterface({ input: stream }).on('line', (text) => console.log(text.replace(woven, '')))
server.once('exit', (code) => process.exit(code ?? 1))
setTimeout(() => inLine(() => store.sweep()), SWEEP_AFTER_MS).unref()
