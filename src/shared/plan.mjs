import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { readJson } from '../places.mjs'
import { OWN_WORD, readPlan } from '../project.mjs'
import { importsOf, targetsOf } from './imports.mjs'
import { LOCKS, readLayout } from './layout.mjs'
import { EDITED, editNext } from './next-edits.mjs'
import { readTsconfig } from './tsconfig.mjs'

const LOCAL = /^(workspace|file|link|portal):/
const AT_THE_TOP = /^(postcss\.config\..+|tsconfig.*\.json|jsconfig\.json|pnpm-workspace\.yaml|\.npmrc|\.babelrc.*|babel\.config\..+)$/
const ENV = /^\.env(\.local|\.development|\.development\.local)?$/
export const FOLDER = '.one-dev-server'

const git = (dir, ...args) => {
  try { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { return '' }
}

const nodes = new Map([[undefined, false]])
const canEdit = (node) => {
  if (!nodes.has(node)) {
    try { nodes.set(node, execFileSync(node, ['-p', 'typeof require("node:module").registerHooks'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim() === 'function') } catch { nodes.set(node, false) }
  }
  return nodes.get(node)
}

const mains = new Map()
const mainOf = (dir) => {
  if (!mains.has(dir)) {
    const [top, common] = git(dir, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir').split('\n')
    mains.set(dir, top ? { top, main: join(dirname(common), relative(top, realpathSync(dir))) } : { top: dir, main: dir })
  }
  return mains.get(dir)
}

const lockOf = (dir, top) => {
  for (let at = dir; ; at = dirname(at)) {
    const name = LOCKS.find((one) => existsSync(join(at, one)))
    if (name) return join(at, name)
    if (at === top || dirname(at) === at) return null
  }
}

const nextIn = (dir) => {
  const path = join(dir, 'node_modules/next/package.json')
  return existsSync(path) ? dirname(realpathSync(path)) : null
}

const checked = new Map()
const checkNext = (next) => {
  if (!checked.has(next)) {
    try {
      for (const file of EDITED) editNext(file, readFileSync(join(next, file), 'utf8'))
      checked.set(next, '')
    } catch (error) {
      checked.set(next, `Next.js ${readJson(join(next, 'package.json'), {}).version} is not known yet: ${error.message}`)
    }
  }
  return checked.get(next)
}

const reads = (root, paths) => {
  const seen = new Map()
  const take = (path) => { if (!seen.has(path) && existsSync(path) && statSync(path).isFile()) seen.set(path, readFileSync(path)); return seen.get(path) }
  for (const path of paths) take(join(root, path))
  return { seen, take }
}

const closure = (dir, roots, aliases, take) => {
  const names = { has: (path) => existsSync(join(dir, path)) && statSync(join(dir, path)).isFile() }
  const line = [...roots]
  const seen = new Set(line)
  for (const path of line) {
    const body = take(join(dir, path))
    for (const one of importsOf(String(body), path, aliases)) {
      if (one.kind === 'template') continue
      for (const target of targetsOf(one, names)) if (!seen.has(target)) { seen.add(target); line.push(target) }
    }
  }
  return line.map((path) => String(take(join(dir, path)))).join('\n')
}

const study = (copy) => {
  const { dir } = copy
  const plan = readPlan(dir)
  const { top, main } = mainOf(dir)
  const files = readdirSync(dir)
  const tops = ['package.json', 'one-dev-server.json', ...files.filter((one) => AT_THE_TOP.test(one))]
  const { seen, take } = reads(dir, tops)
  const done = (answer) => ({ ...answer, marks: marksOf([...seen.keys(), dir]) })
  if (!plan.shared) return done({ why: '' })
  if (plan.command) return done({ why: 'it starts with its own command' })
  const node = [copy.node, process.execPath].find(canEdit)
  if (!node) return done({ why: 'Node.js cannot edit modules while they load here. Use 22.15 or newer' })
  if (process.platform === 'win32') return done({ why: 'Windows is not supported yet' })
  const layout = readLayout(dir)
  if (layout.why) return done({ why: layout.why })
  const pack = JSON.parse(String(take(join(dir, 'package.json'))))
  const needs = { ...pack.devDependencies, ...pack.dependencies }
  const local = Object.entries(needs).find(([, version]) => LOCAL.test(version))
  if (local) return done({ why: `${local[0]} comes from a folder beside the project` })
  if (/^\D*3\b/.test(needs.tailwindcss ?? '')) return done({ why: 'Tailwind CSS 3 reads the classes from fixed folders' })
  const lock = lockOf(dir, top)
  if (lock) take(lock)
  const { aliases } = readTsconfig(dir)
  const config = closure(dir, [layout.config].filter(Boolean), aliases, take)
  closure(dir, [layout.start, layout.mdx].filter(Boolean), aliases, take)
  for (const [name, value] of Object.entries(plan.env ?? {})) {
    if (!OWN_WORD.test(value)) continue
    if (name.startsWith('NEXT_PUBLIC_')) return done({ why: `${name} changes per copy, and Next.js writes it into the code` })
    if (new RegExp(`\\b${name}\\b`).test(config)) return done({ why: `the config of Next.js reads ${name}, which changes per copy` })
  }
  const env = [...new Set([...files, ...(existsSync(main) ? readdirSync(main) : [])])].filter((one) => ENV.test(one)).sort()
  const matcher = layout.door ? String(take(join(dir, layout.door))).match(/export const config\b[\s\S]*$/)?.[0] ?? '' : ''
  const sum = createHash('sha1')
  const add = (...parts) => { for (const part of parts) sum.update(part).update('\0') }
  const { shared, ...rest } = plan
  add(JSON.stringify([rest, needs, pack.overrides, pack.pnpm, pack.resolutions, pack.type]), matcher, layout.at, layout.intl ?? '', layout.door ?? '')
  for (const [path, body] of seen) if (!/\/(package|one-dev-server)\.json$/.test(path) && path !== join(dir, layout.door ?? '-')) add(relative(top, path), body)
  for (const one of env) { const body = take(join(dir, one)) ?? take(join(main, one)); if (body) add(one, body) }
  return done({ key: sum.digest('hex').slice(0, 10), node, main, lock: lock && relative(dir, lock) })
}

const marksOf = (paths) => paths.map((path) => { const { mtimeMs, size } = statSync(path, { throwIfNoEntry: false }) ?? {}; return { path, mtimeMs, size } })
const isFresh = (marks) => marks.every(({ path, mtimeMs, size }) => { const now = statSync(path, { throwIfNoEntry: false }); return now?.mtimeMs === mtimeMs && now?.size === size })

const sameFile = (one, other) => { try { return readFileSync(one).equals(readFileSync(other)) } catch { return false } }

export const createPlanner = () => {
  const known = new Map()

  const planOf = (copy) => {
    const old = known.get(copy.dir)
    if (old && isFresh(old.marks)) return old
    let plan
    try { plan = study(copy) } catch (error) { plan = { why: error.message, marks: [] } }
    known.set(copy.dir, plan)
    return plan
  }

  const baseOf = (copy, plan, others) => {
    const candidates = [plan.main, copy.dir, ...others.map((one) => one.dir)]
    const withModules = candidates.find((dir) => existsSync(dir) && nextIn(dir) && (dir === copy.dir || !plan.lock || sameFile(join(dir, plan.lock), join(copy.dir, plan.lock))))
    if (!withModules) return { why: 'no copy with these dependencies has them installed' }
    const next = nextIn(withModules)
    const holder = realpathSync(next.slice(0, next.indexOf('/node_modules/')))
    const real = realpathSync(withModules)
    const modules = realpathSync(join(withModules, 'node_modules'))
    const base = modules.startsWith(`${real}/`) ? real : dirname(modules)
    const root = base === holder || base.startsWith(`${holder}/`) ? holder : base
    const why = checkNext(next)
    const isInside = (dir) => dir === root || dir.startsWith(`${root}/`)
    const source = [withModules, plan.main].find((dir) => dir !== copy.dir && isInside(realpathSync(dir)) && existsSync(join(dir, 'package.json')) && planOf({ dir }).key === plan.key) ?? copy.dir
    return why ? { why } : { base, source, main: plan.main, root, next, version: readJson(join(next, 'package.json'), {}).version, options: optionsFor(next) }
  }

  return { planOf, baseOf, forget: (dir) => known.delete(dir) }
}

const optionsFor = (next) => {
  const schema = readFileSync(join(next, 'dist/server/config-schema.js'), 'utf8')
  const known = (all) => Object.fromEntries(Object.entries(all).filter(([name]) => schema.includes(`${name}:`)))
  return { ...known({ agentRules: false }), experimental: known({ turbopackSeedCacheFromWorktree: false, turbopackMemoryEviction: 'full' }) }
}
