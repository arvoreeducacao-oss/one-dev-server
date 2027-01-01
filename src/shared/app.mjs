import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, relative } from 'node:path'
import { importsOf, targetsOf } from './imports.mjs'
import { LOCKS, catchesAll } from './layout.mjs'
import { copyFile, dropOwn } from './public.mjs'

const OURS = new Set(['app', 'src', 'pages', 'public', 'v', 'soon', 'frozen', 'node_modules', 'package.json', 'tsconfig.json', 'jsconfig.json', 'next-env.d.ts', 'AGENTS.md', 'CLAUDE.md', ...LOCKS])
const COPIED = /^(package\.json|postcss\.config\..+)$/
const withoutEnd = (path) => path.slice(0, path.length - extname(path).length)
const wayTo = (from, to) => { const way = relative(dirname(from), to); return way.startsWith('.') ? way : `./${way}` }

export const HEADER = 'x-one-dev-copy'

const wrapper = ({ first, root, options: { experimental, ...top } }) => `import first from '${first}'

const byCopy = { source: '/:path*', has: [{ type: 'header', key: '${HEADER}', value: '(?<copy>[a-z0-9-]+)' }], destination: '/:copy/:path*' }

export default async (phase, context) => {
  const one = typeof first === 'function' ? await first(phase, context) : first
  const shared = globalThis[Symbol.for('one-dev-server')]
  if (shared) shared.basePath = one.basePath ?? ''
  return {
    ...one,
    ...${JSON.stringify(top)},
    outputFileTracingRoot: ${JSON.stringify(root)},
    turbopack: { ...one.turbopack, root: ${JSON.stringify(root)} },
    experimental: { ...one.experimental, ...${JSON.stringify(experimental)} },
    rewrites: async () => {
      const said = (await one.rewrites?.()) ?? []
      const all = Array.isArray(said) ? { afterFiles: said } : said
      return { beforeFiles: all.beforeFiles ?? [], afterFiles: [...(all.afterFiles ?? []), byCopy], fallback: all.fallback ?? [] }
    }
  }
}
`

const MISSING = `import { notFound } from 'next/navigation'

export default function Missing() { notFound() }
`

const notIgnored = (dir, names) => {
  if (!names.length) return names
  const { status, stdout } = spawnSync('git', ['-C', dir, 'check-ignore', '-z', '--', ...names], { encoding: 'utf8' })
  return status === 0 ? names.filter((one) => !stdout.split('\0').includes(one)) : names
}

export const createApp = ({ out, source, main, root, layout, aliases, settings, store, options }) => {
  const freeze = (roots) => {
    const names = { has: (path) => existsSync(join(source, path)) && lstatSync(join(source, path)).isFile() }
    const line = [...roots]
    const seen = new Set(line)
    for (const path of line) {
      const text = readFileSync(join(source, path), 'utf8')
      const from = join(out, 'frozen', path)
      let whole = ''
      let end = 0
      for (const one of importsOf(text, path, aliases)) {
        const [target] = one.kind === 'template' ? [] : targetsOf(one, names)
        if (target === undefined) continue
        whole += text.slice(end, one.at[0]) + wayTo(from, join(out, 'frozen', one.aim))
        end = one.at[1]
        if (!seen.has(target)) { seen.add(target); line.push(target) }
      }
      store.put(join('frozen', path), whole + text.slice(end))
    }
  }

  const isInside = (path) => path.startsWith(`${root}/`)

  const copyWhole = (at, from, names) => {
    if (statSync(from).isFile()) return copyFile(from, join(out, at))
    const inside = relative(source, from)
    for (const path of names) if (path.startsWith(`${inside}/`)) copyFile(join(source, path), join(out, at, relative(inside, path)))
  }

  const link = (at, to, names = []) => {
    const path = join(out, at)
    if (!existsSync(to)) return
    if (!isInside(realpathSync(to))) {
      rmSync(path, { recursive: true, force: true })
      return copyWhole(at, to, names)
    }
    try {
      if (readlinkSync(path) === to) return
    } catch {}
    rmSync(path, { recursive: true, force: true })
    mkdirSync(dirname(path), { recursive: true })
    symlinkSync(to, path)
  }

  const taken = new Set([...OURS, ...[layout.config, layout.door, layout.client, layout.start, layout.mdx, layout.intl].filter(Boolean).flatMap((path) => [path.split('/')[0], path.split('/').at(-1)])])
  const rest = readdirSync(source).filter((one) => !taken.has(one) && !COPIED.test(one) && (!one.startsWith('.') || one.startsWith('.env')))
  const folders = notIgnored(source, rest.filter((one) => statSync(join(source, one), { throwIfNoEntry: false })?.isDirectory()))

  const linkTheRest = (names) => {
    for (const one of rest) link(one, join(source, one), names)
    if (existsSync(main)) for (const one of readdirSync(main)) if (one.startsWith('.env') && !existsSync(join(source, one))) link(one, join(main, one))
    if (existsSync(join(source, 'public'))) for (const one of readdirSync(join(source, 'public'))) link(join('public', one), join(source, 'public', one), names)
  }

  const labels = (path) => {
    const all = [...store.copies.keys()].map((name) => [name, store.labelOf(name, path)]).filter(([, label]) => label)
    const [[, common] = []] = all
    return { common, apart: all.filter(([, label]) => label !== common) }
  }

  const choices = ({ common, apart }, load) => `const common = () => ${load(common)}
const apart = { ${apart.map(([name, label]) => `'${name}': () => ${load(label)}`).join(', ')} }`

  const nameIn = (path) => path.split('/').at(-1)

  const putDoors = () => {
    const [[name, { names }]] = store.copies
    for (const path of names) {
      if (!layout.isForAll(path)) continue
      const at = join('app', nameIn(path))
      const whole = join(out, 'v', store.labelOf(name, path), path)
      store.put(at, /\.(ts|js)$/.test(path) ? `export { default } from '${wayTo(join(out, at), withoutEnd(whole))}'\n` : readFileSync(whole))
    }
    if (layout.door) {
      const all = labels(layout.door)
      const at = nameIn(layout.door)
      const way = (label) => `./v/${label}/${withoutEnd(layout.door)}`
      const word = withoutEnd(at)
      const matcher = readFileSync(join(source, layout.door), 'utf8').match(/export const config\b[\s\S]*$/)?.[0] ?? ''
      if (all.common) {
        store.put(at, `${choices(all, (label) => `require('${way(label)}')`)}

export const ${word} = (request, event) => {
  const own = (apart[request.headers.get('${HEADER}')] ?? common)()
  return (own.${word} ?? own.default)(request, event)
}

${matcher}`)
      }
    }
    if (layout.intl) {
      const all = labels(layout.intl)
      const way = (label) => wayTo(join(out, layout.intl), join(out, 'v', label, withoutEnd(layout.intl)))
      if (all.common) {
        store.put(layout.intl, all.apart.length ? `import { headers } from 'next/headers'

${choices(all, (label) => `import('${way(label)}')`)}

export default async (asked) => (await (apart[(await headers()).get('${HEADER}')] ?? common)()).default(asked)
` : `export { default } from '${way(all.common)}'\n`)
      }
    }
    if (layout.client) {
      const all = labels(layout.client)
      const at = nameIn(layout.client)
      const way = (label) => `./v/${label}/${withoutEnd(layout.client)}`
      if (all.common) {
        store.put(at, all.apart.length ? `${choices(all, (label) => `require('${way(label)}')`)}
const own = (apart[window.location.hostname.split('.').at(-3)] ?? common)()

export const onRouterTransitionStart = (...all) => own.onRouterTransitionStart?.(...all)
` : `export * from '${way(all.common)}'\n`)
      }
    }
  }

  const putMissing = (name) => {
    const copy = store.copies.get(name)
    const routes = [...copy.links.keys()].map((at) => at.slice(`app/${name}/`.length))
    const at = join('app', name, '[...missing]', 'page.js')
    if (catchesAll(routes) || !routes.some((route) => /^(\([^/]*\)\/)*layout\./.test(route))) return rmSync(join(out, dirname(at)), { recursive: true, force: true })
    mkdirSync(join(out, dirname(at)), { recursive: true })
    if (!existsSync(join(out, at))) writeFileSync(join(out, at), MISSING)
  }

  const close = (name) => {
    dropOwn(out, name)
    if (store.copies.size) putDoors()
  }

  const begin = (first) => {
    linkTheRest(store.copies.get(first).names)
    for (const one of readdirSync(source)) if (COPIED.test(one)) cpSync(join(source, one), join(out, one))
    store.put(layout.settingsName ?? 'tsconfig.json', `${JSON.stringify(settings ?? { compilerOptions: {} }, null, 2)}\n`)
    store.put('.gitignore', '!*\n/.next/\nnode_modules\n')
    if (layout.config) freeze([layout.config])
    else store.put('frozen/next.config.mjs', 'export default {}\n')
    const config = layout.config ?? 'next.config.mjs'
    const isTyped = /\.m?ts$/.test(config)
    store.put(isTyped ? config : 'next.config.mjs', wrapper({ first: `./frozen/${isTyped ? withoutEnd(config) : config}`, root, options }))
    for (const path of [layout.start, layout.mdx].filter(Boolean)) {
      freeze([path])
      store.put(nameIn(path), `export * from './frozen/${withoutEnd(path)}'\n`)
    }
    putDoors()
  }

  return { begin, close, folders, refresh: (name) => { putDoors(); putMissing(name) } }
}
