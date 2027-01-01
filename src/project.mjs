import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, delimiter, dirname, join } from 'node:path'
import { cleanEnv, readJson } from './places.mjs'

export const slug = (text) => String(text || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/^@[^/]+\//, '')
  .replace(/^[._]*(wt|worktree)-/, '')
  .replace(/[^a-z0-9]+/g, '-')
  .slice(0, 40)
  .replace(/^-+|-+$/g, '')

const git = (dir, ...args) => {
  try { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { return '' }
}

const folderOf = (dir) => {
  for (let at = realpathSync(dir); ; at = dirname(at)) {
    if (existsSync(join(at, 'package.json'))) return at
    if (dirname(at) === at) throw new Error(`no package.json in ${dir} or above it`)
  }
}

const copyOf = (dir) => {
  const [top, own, common] = git(dir, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir').split('\n')
  if (!top) return slug(basename(dir))
  return own === common ? 'main' : slug(basename(top))
}

export const readPlan = (dir) => {
  const pack = readJson(join(dir, 'package.json'), {})
  const plan = { ...(pack.oneDevServer || {}), ...readJson(join(dir, 'one-dev-server.json'), {}) }
  const usesNext = !!(pack.dependencies?.next || pack.devDependencies?.next)
  return { ...plan, shared: plan.shared === true, project: slug(plan.project || pack.name || basename(dir)), usesNext }
}

export const readCopy = (from, asked = {}) => {
  const dir = folderOf(from)
  const plan = readPlan(dir)
  if (!plan.command && !plan.usesNext) throw new Error(`${dir} is not a Next.js project. Say how it starts in package.json: "oneDevServer": { "command": "vite --port {port}" }`)
  const name = slug(asked.name || copyOf(dir))
  if (!name || !plan.project) throw new Error(`no name for the copy in ${dir}. Give one with --name`)
  return { id: `${name}.${plan.project}`, name, project: plan.project, dir }
}

export const OWN_WORD = /\{(port|url|host|name|[\w-]+\.(port|url))\}/

const fill = (text, words) => String(text).replace(/\{([\w.-]+)\}/g, (whole, key) => (key in words ? words[key] : whole))

const binsOf = (dir) => {
  const up = dirname(dir)
  return [join(dir, 'node_modules/.bin'), ...(up === dir ? [] : binsOf(up))]
}

const nextOf = (dir) => {
  try {
    return join(dirname(createRequire(join(dir, 'package.json')).resolve('next/package.json')), 'dist/bin/next')
  } catch {
    throw new Error(`next is not installed in ${dir}. Install the dependencies first`)
  }
}

const MODULES = new URL('./shared/modules.mjs', import.meta.url).href

export const readStart = (copy, { url, port, portOf, base = copy.dir }) => {
  const plan = readPlan(copy.dir)
  const words = { port: String(port), url, host: new URL(url).host, name: copy.name }
  const helpers = Object.entries(plan.services || {}).map(([name, command]) => {
    const own = portOf(name)
    Object.assign(words, { [`${name}.port`]: String(own), [`${name}.url`]: `http://localhost:${own}` })
    return { name, command, port: own }
  })
  const node = copy.node && existsSync(copy.node) ? copy.node : process.execPath
  const env = { ...cleanEnv(), NO_COLOR: '1', NEXT_TELEMETRY_DISABLED: '1', PORT: String(port) }
  env.PATH = [...new Set([...binsOf(copy.dir), ...binsOf(base)]), dirname(node), env.PATH].filter(Boolean).join(delimiter)
  const own = Object.fromEntries(Object.entries(plan.env || {}).map(([key, value]) => [key, fill(value, words)]))
  Object.assign(env, own)
  const lends = base !== copy.dir && !existsSync(join(copy.dir, 'node_modules'))
  const modules = lends ? { ONE_DEV_SERVER_MODULES: base, NODE_PATH: [join(base, 'node_modules'), env.NODE_PATH].filter(Boolean).join(delimiter), NODE_OPTIONS: `${env.NODE_OPTIONS ?? ''} --import ${MODULES}`.trim() } : {}
  return {
    node,
    env,
    own,
    modules,
    setup: plan.setup && { run: ['sh', '-c', fill(plan.setup, words)] },
    helpers: helpers.map((one) => ({ ...one, run: ['sh', '-c', fill(one.command, { ...words, port: String(one.port) })] })),
    run: plan.command ? ['sh', '-c', fill(plan.command, words)] : [node, nextOf(base), 'dev', '--hostname', 'localhost', '--port', String(port)]
  }
}

export const lastLines = (path, count = 40) => {
  try { return readFileSync(path, 'utf8').trimEnd().split('\n').slice(-count).join('\n') } catch { return '' }
}
