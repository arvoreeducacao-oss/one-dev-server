import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { HAS_IMPORTS } from './imports.mjs'
import { createReader, nameTrees, sumOf } from './project.mjs'
import { isTailwindEntry, scannedFrom, withSources } from './tailwind.mjs'

const STYLE = /^v\/(.+\.(?:css|scss|less))$/
const EVERY_COPY = /\/\*\//
const POKE = 'one-dev-server.html'
const same = (one, other) => one.length === other.length && one.every((value, at) => value.aim === other[at].aim && value.kind === other[at].kind)
const wayFrom = (from, to) => { const way = relative(dirname(from), to); return way.startsWith('.') ? way : `./${way}` }

export const createStore = ({ out, base, aliases, rootsOf, routeOf, hints = new Map(), onMove = async () => {}, besideSources = () => [] }) => {
  const reader = createReader()
  const copies = new Map()
  const users = new Map()
  const versions = new Map()
  const written = new Map()
  const made = new Set()
  const entries = new Map()
  const restyled = new Set()
  const touched = new Set()
  const rounds = new Map()
  const placeOf = (label, path) => `${label}/${path}`
  const keyOf = (path, tree) => `${path}@${tree}`

  const touch = (path) => { const [top, label] = path.split('/'); if (top === 'v') touched.add(label) }

  const put = (path, body) => {
    const sum = sumOf(Buffer.from(body))
    if (written.get(path) === sum) return false
    const at = join(out, path)
    if (!written.has(path) && existsSync(at) && sumOf(readFileSync(at)) === sum) { written.set(path, sum); return false }
    if (!made.has(dirname(at))) { mkdirSync(dirname(at), { recursive: true }); made.add(dirname(at)) }
    writeFileSync(at, body)
    written.set(path, sum)
    touch(path)
    const [, place] = STYLE.exec(path) ?? []
    if (place) restyled.add(place)
    return true
  }

  const drop = (path) => {
    rmSync(join(out, path), { force: true })
    written.delete(path)
    touch(path)
    rounds.delete(path.slice(2))
  }

  const addUser = (label, path, name) => {
    const place = placeOf(label, path)
    if (!users.has(place)) users.set(place, new Set())
    users.get(place).add(name)
  }

  const newLabel = (name, path, tree) => {
    const key = keyOf(path, tree)
    const hint = hints.get(key)
    let label = hint && !users.has(placeOf(hint, path)) ? hint : name
    for (let i = 2; users.has(placeOf(label, path)); i += 1) label = `${name}.${i}`
    versions.set(key, label)
    return label
  }

  const labelsOf = (name) => {
    const { files, labels } = copies.get(name)
    if (labels) return labels
    return (copies.get(name).labels = new Set([name, ...[...files.values()].map((file) => file.label)]))
  }

  const dress = (file, text) => {
    const place = placeOf(file.label, file.path)
    entries.set(place, { path: file.path, way: scannedFrom(text), isWide: EVERY_COPY.test(text) })
    const labels = [...new Set([...users.get(place)].flatMap((name) => [...labelsOf(name)]))].sort()
    const from = join(out, 'v', place)
    for (const label of labels) mkdirSync(join(out, 'v', label), { recursive: true })
    return withSources(text, {
      sources: [...labels.map((label) => wayFrom(from, join(out, 'v', label))), ...besideSources().map((one) => wayFrom(from, join(out, one)))],
      within: (way) => labels.map((label) => wayFrom(from, join(out, 'v', label, dirname(file.path), way)))
    })
  }

  const bodyOf = (copy, file) => {
    const plain = plainBodyOf(copy, file)
    const body = isTailwindEntry(file.path, plain) ? dress(file, plain.toString('utf8')) : plain
    const round = rounds.get(placeOf(file.label, file.path))
    return round ? `${body}\n/* ${round} */\n` : body
  }

  const putAll = (copy, paths) => {
    const isLast = (path) => entries.has(placeOf(copy.files.get(path).label, path)) || path.endsWith('.css')
    let count = 0
    for (const path of [...paths].sort((one, other) => isLast(one) - isLast(other))) {
      const file = copy.files.get(path)
      if (put(join('v', file.label, path), bodyOf(copy, file))) count += 1
    }
    return count
  }

  const dressAgain = () => {
    for (const [place, { path }] of entries) {
      const [name] = users.get(place) ?? []
      if (name === undefined) { entries.delete(place); continue }
      const copy = copies.get(name)
      try { put(join('v', place), bodyOf(copy, copy.files.get(path))) } catch (error) { if (!error.again && error.code !== 'ENOENT') throw error }
    }
  }

  const entriesOf = (name) => [...entries.keys()].filter((place) => users.get(place)?.has(name))

  const nearby = (name) => {
    const own = entriesOf(name)
    return { own, near: [...new Set([name, ...own.flatMap((place) => [...users.get(place)])])] }
  }

  const takeWrite = (name) => {
    const styles = [...restyled].filter((place) => !entries.has(place))
    const isReached = ([place, { isWide }]) => isWide || [...users.get(place) ?? []].some((one) => [...touched].some((label) => labelsOf(one).has(label)))
    const reached = touched.size ? [...entries].filter(isReached).map(([place]) => place) : []
    restyled.clear()
    touched.clear()
    return { styles, touched: reached, ...nearby(name) }
  }

  const writeAgain = (place) => {
    const path = place.slice(place.indexOf('/') + 1)
    const round = rounds.get(place) ?? 0
    rounds.set(place, round + 1)
    for (const name of users.get(place) ?? []) {
      const copy = copies.get(name)
      try { return put(join('v', place), bodyOf(copy, copy.files.get(path))) } catch (error) { if (!error.again && error.code !== 'ENOENT') throw error }
    }
  }

  const scanAgain = (name, place) => {
    const { path, way } = entries.get(place) ?? {}
    if (path === undefined || !users.get(place).has(name)) return
    if (way === undefined) return writeAgain(place)
    const copy = copies.get(name)
    const poke = way ? join('v', name, dirname(path), way, POKE) : join('v', name, POKE)
    copy.pokes.set(poke, (copy.pokes.get(poke) ?? 0) + 1)
    put(poke, `<!-- ${copy.pokes.get(poke)} -->\n`)
  }

  const styleAgain = (name, { styles, scans }) => {
    for (const place of styles) writeAgain(place)
    for (const place of scans) scanAgain(name, place)
    return [...new Set([...styles, ...scans].flatMap((place) => [...users.get(place) ?? []]))]
  }

  const plainBodyOf = (copy, file) => {
    const body = readFileSync(join(copy.dir, file.path))
    if (sumOf(body) !== file.sum) throw Object.assign(new Error(`${file.path} changed while it was read`), { again: true })
    if (!file.imports.length) return body
    const from = join(out, 'v', file.label, file.path)
    const text = body.toString('utf8')
    let whole = ''
    let end = 0
    for (const [at, one] of file.imports.entries()) {
      const [target] = file.targets[at]
      let way
      if (target !== undefined) {
        const { label } = copy.files.get(target)
        if (one.known && one.spec.startsWith('.') && label === file.label) continue
        way = wayFrom(from, join(out, 'v', label, one.aim))
      } else if (one.aim.startsWith('..') || one.aim.startsWith('node_modules/')) way = wayFrom(from, join(base, one.aim))
      else if (one.kind === 'source' && one.spec.startsWith('.')) way = wayFrom(from, join(out, 'v/*', one.aim))
      else continue
      whole += text.slice(end, one.at[0]) + way
      end = one.at[1]
    }
    return end ? whole + text.slice(end) : body
  }

  const linksOf = (name, copy) => {
    const links = new Map()
    for (const path of copy.linked) links.set(join('app', name, routeOf(path)), join('v', copy.files.get(path).label, path))
    return links
  }

  const link = (at, to) => {
    const path = join(out, at)
    mkdirSync(dirname(path), { recursive: true })
    const draft = `${path}.part`
    rmSync(draft, { force: true })
    symlinkSync(relative(dirname(path), join(out, to)), draft)
    renameSync(draft, path)
  }

  const relink = async (name, copy, links) => {
    const turned = [...links].filter(([at, to]) => copy.links.get(at) !== to)
    const gone = [...copy.links.keys()].filter((at) => !links.has(at))
    const moved = turned.filter(([at]) => copy.links.has(at)).map(([at]) => relative('app', at))
    if (moved.length) await onMove(name, moved)
    for (const [at, to] of turned) link(at, to)
    for (const at of gone) rmSync(join(out, at), { force: true })
    copy.links = links
    return { moved: moved.length, routes: gone.length + turned.length - moved.length }
  }

  const importersOf = (copy) => {
    if (copy.importers) return copy.importers
    copy.importers = new Map()
    for (const file of copy.files.values()) for (const to of file.to) copy.importers.set(to, [...(copy.importers.get(to) ?? []), file.path])
    return copy.importers
  }

  const fork = async (name, copy, paths) => {
    const fresh = []
    for (const path of paths) {
      const file = copy.files.get(path)
      if (!existsSync(join(copy.dir, path))) return null
      const body = readFileSync(join(copy.dir, path))
      const sum = sumOf(body)
      if (sum === file.sum) continue
      const imports = HAS_IMPORTS.test(path) ? reader.importsIn(path, sum, aliases, () => body) : []
      if (!same(imports, file.imports)) return null
      const { mtimeMs, size } = statSync(join(copy.dir, path))
      fresh.push([file, { sum, imports }, { mtimeMs, size, sum }])
    }
    for (const [file, now, stamp] of fresh) { Object.assign(file, now); copy.stamps.set(file.path, stamp) }
    if (!fresh.length) return { written: 0, moved: 0, routes: 0 }
    const importers = importersOf(copy)
    const reached = new Set(fresh.map(([file]) => file.path))
    for (const path of reached) for (const one of importers.get(path) ?? []) reached.add(one)
    const before = new Map([...reached].map((path) => [path, copy.files.get(path).tree]))
    nameTrees(copy.files, before)
    const shared = [...reached].filter((path) => users.get(placeOf(copy.files.get(path).label, path)).size > 1)
    const leaving = new Set(shared)
    for (const path of reached) {
      if (leaving.has(path)) continue
      const { label, tree } = copy.files.get(path)
      if (versions.get(keyOf(path, before.get(path))) === label) versions.delete(keyOf(path, before.get(path)))
      if (!versions.has(keyOf(path, tree))) versions.set(keyOf(path, tree), label)
    }
    for (const path of shared) {
      const file = copy.files.get(path)
      users.get(placeOf(file.label, path)).delete(name)
      file.label = versions.get(keyOf(path, file.tree)) ?? newLabel(name, path, file.tree)
      addUser(file.label, path, name)
    }
    copy.labels = null
    const count = putAll(copy, shared.length ? reached : fresh.map(([file]) => file.path))
    const links = shared.some((path) => copy.linked.has(path)) ? linksOf(name, copy) : copy.links
    return { written: count, ...(links === copy.links ? { moved: 0, routes: 0 } : await relink(name, copy, links)) }
  }

  const readAll = async (name, dir) => {
    const old = copies.get(name)
    const read = await reader.read({ dir, aliases, rootsOf, stamps: old?.stamps })
    const outside = read.missing.find(({ aim }) => aim.startsWith('..') && !aim.startsWith('../node_modules/'))
    if (outside) throw Object.assign(new Error(`${outside.path} imports ${outside.spec}, outside the project folder`), { apart: true })
    nameTrees(read.files)
    const copy = { dir, files: read.files, names: read.names, dirs: read.dirs, stamps: read.stamps, missing: read.missing, links: old?.links ?? new Map(), pokes: old?.pokes ?? new Map(), linked: new Set([...read.roots].filter((path) => routeOf(path) !== null)) }
    const fresh = new Set()
    const gone = new Set()
    for (const [path, file] of old?.files ?? []) {
      const place = placeOf(file.label, path)
      const now = copy.files.get(path)
      if (now?.tree === file.tree) { now.label = file.label; continue }
      if (now && users.get(place).size === 1) {
        if (versions.get(keyOf(path, file.tree)) === file.label) versions.delete(keyOf(path, file.tree))
        const other = versions.get(keyOf(path, now.tree))
        if (other === undefined) {
          now.label = file.label
          versions.set(keyOf(path, now.tree), file.label)
          fresh.add(path)
          continue
        }
      }
      users.get(place).delete(name)
      if (!users.get(place).size) {
        users.delete(place)
        gone.add(place)
        if (versions.get(keyOf(path, file.tree)) === file.label) versions.delete(keyOf(path, file.tree))
      }
    }
    for (const [path, file] of copy.files) {
      if (file.label) continue
      const known = versions.get(keyOf(path, file.tree))
      file.label = known ?? newLabel(name, path, file.tree)
      if (known === undefined) fresh.add(path)
      addUser(file.label, path, name)
      gone.delete(placeOf(file.label, path))
    }
    copies.set(name, copy)
    const count = putAll(copy, old?.unsure ? copy.files.keys() : fresh)
    let turned
    if (old) turned = await relink(name, copy, linksOf(name, copy))
    else {
      copy.links = linksOf(name, copy)
      rmSync(join(out, 'soon', name), { recursive: true, force: true })
      rmSync(join(out, 'app', name), { recursive: true, force: true })
      for (const [at, to] of copy.links) link(at.replace(/^app/, 'soon'), to)
      mkdirSync(join(out, 'app'), { recursive: true })
      if (copy.links.size) renameSync(join(out, 'soon', name), join(out, 'app', name))
      turned = { moved: 0, routes: copy.links.size }
    }
    for (const place of gone) drop(join('v', place))
    return { written: count, ...turned }
  }

  const sync = async (name, dir, paths) => {
    for (let turn = 0; ; turn += 1) {
      try {
        const copy = copies.get(name)
        const quick = copy && paths && paths.every((path) => copy.files.has(path)) ? await fork(name, copy, paths) : null
        const said = quick ?? await readAll(name, dir)
        dressAgain()
        return said
      } catch (error) {
        if (!error.again || turn === 5) throw error
        const copy = copies.get(name)
        if (copy) { copy.unsure = true; copy.stamps.clear() }
        paths = undefined
      }
    }
  }

  const leave = (name) => {
    const copy = copies.get(name)
    if (!copy) return false
    rmSync(join(out, 'app', name), { recursive: true, force: true })
    for (const [path, file] of copy.files) {
      const place = placeOf(file.label, path)
      users.get(place).delete(name)
      if (users.get(place).size) continue
      users.delete(place)
      if (versions.get(keyOf(path, file.tree)) === file.label) versions.delete(keyOf(path, file.tree))
      drop(join('v', place))
    }
    for (const poke of copy.pokes.keys()) drop(poke)
    copies.delete(name)
    dressAgain()
    return true
  }

  const sweep = () => {
    const walk = (at) => {
      for (const one of readdirSync(join(out, at), { withFileTypes: true })) {
        const path = join(at, one.name)
        if (one.isDirectory()) walk(path)
        else if (!written.has(path)) rmSync(join(out, path), { force: true })
      }
    }
    if (existsSync(join(out, 'v'))) walk('v')
  }

  const labelOf = (name, path) => copies.get(name)?.files.get(path)?.label

  const everyFileOf = (name, roots) => {
    const { files } = copies.get(name)
    const all = new Set(roots.filter((path) => files.has(path)))
    for (const path of all) for (const to of files.get(path).to) all.add(to)
    return [...all].map((path) => files.get(path))
  }

  return { sync, leave, sweep, put, nearby, takeWrite, styleAgain, labelOf, everyFileOf, copies, users, versions }
}
