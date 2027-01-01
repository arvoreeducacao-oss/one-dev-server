import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const LOCKS = ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lock', 'bun.lockb', 'npm-shrinkwrap.json']
const ROUTE_FILE = /^(page|layout|template|loading|error|global-error|not-found|forbidden|unauthorized|default|route|icon\d*|apple-icon\d*|opengraph-image\d*(\.alt)?|twitter-image\d*(\.alt)?|sitemap)\.(tsx?|jsx?|mdx?|ico|png|svg|jpe?g|gif|txt|xml)$/
const ONE_FOR_ALL = /^(favicon\.ico|(manifest|robots)\.(ts|js|json|webmanifest|txt))$/
const NEXT_CONFIGS = ['next.config.ts', 'next.config.mts', 'next.config.mjs', 'next.config.js']
const ENDS = ['.ts', '.tsx', '.js', '.jsx', '.mjs']
const INTL_PLUGIN = /createNextIntlPlugin\(\s*(?:\{[^}]*?requestConfig\s*:\s*)?(['"])([^'"]+)\1/

const firstOf = (dir, names) => names.find((one) => existsSync(join(dir, one)))

export const readLayout = (dir) => {
  const at = ['app', 'src/app'].find((one) => existsSync(join(dir, one)))
  if (!at) return { why: 'it has no app folder' }
  const pages = ['pages', 'src/pages'].find((one) => existsSync(join(dir, one)) && readdirSync(join(dir, one)).length)
  if (pages) return { why: `it has a ${pages} folder, and only the App Router is shared` }
  const src = at === 'app' ? '' : 'src/'
  const config = firstOf(dir, NEXT_CONFIGS)
  const beside = (name) => firstOf(dir, ENDS.map((end) => `${src}${name}${end}`))
  const settings = config ? readFileSync(join(dir, config), 'utf8') : ''
  const intl = settings.includes('next-intl/plugin') ? (settings.match(INTL_PLUGIN)?.[2] ?? firstOf(dir, ['i18n/request.ts', 'i18n/request.tsx', 'src/i18n/request.ts', 'src/i18n/request.tsx', 'i18n/request.js', 'src/i18n/request.js'])) : undefined
  return {
    at,
    config,
    door: beside('proxy') ?? beside('middleware'),
    client: beside('instrumentation-client'),
    start: beside('instrumentation'),
    mdx: beside('mdx-components'),
    intl: intl && join(intl)
  }
}

export const routeIn = (at) => (path) => {
  if (!path.startsWith(`${at}/`)) return null
  const route = path.slice(at.length + 1)
  if (ONE_FOR_ALL.test(route)) return null
  return ROUTE_FILE.test(route.split('/').at(-1)) ? route : null
}

export const isForAll = (at) => (path) => path.startsWith(`${at}/`) && ONE_FOR_ALL.test(path.slice(at.length + 1))

export const catchesAll = (routes) => routes.some((route) => /^(\([^/]*\)\/)*\[\[?\.\.\.[^/]+\]\]?\/(page|route)\./.test(route))
