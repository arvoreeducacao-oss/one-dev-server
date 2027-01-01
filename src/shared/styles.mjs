import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CACHE = /\/@alloc\/quick-lru\/index\.js$/
const PLUGIN = /\/@tailwindcss\/postcss\/dist\/index\.(m?js)$/
const KEY = 'one-dev-server.styles'
const KEEPER = `globalThis[Symbol.for('${KEY}')]`
const RESTS_MS = 60_000
const KEEPS_MS = 600_000

const sumOf = (text) => createHash('sha1').update(text).digest('hex')

export const createKeeper = ({ claims, rests = RESTS_MS, keeps = KEEPS_MS, owner = String(process.pid) }) => {
  const caches = new Set()
  const held = new Map()
  const claimOf = (from) => join(claims, sumOf(from))
  const isMine = (from) => { try { return readFileSync(claimOf(from), 'utf8') === owner } catch { return false } }
  const keptFor = (from) => [...caches].flatMap((cache) => [...cache].filter(([key]) => key.startsWith(`${from}:`)).map(([key, value]) => ({ cache, key, value })))

  const use = (from, text) => {
    const sum = sumOf(text)
    if (held.has(from) && held.get(from).sum !== sum) for (const { value } of keptFor(from)) value.mtimes?.clear()
    held.set(from, { sum, usedAt: Date.now(), lookAt: Date.now() + rests })
    mkdirSync(claims, { recursive: true })
    writeFileSync(claimOf(from), owner)
  }

  const forget = () => {
    const before = held.size
    for (const [from, one] of held) {
      if (Date.now() < one.lookAt) continue
      one.lookAt = Date.now() + rests
      if (Date.now() - one.usedAt < keeps && isMine(from) && existsSync(from)) continue
      for (const { cache, key } of keptFor(from)) cache.delete(key)
      held.delete(from)
    }
    return held.size < before
  }

  const follow = (Cache) => class extends Cache {
    constructor (...all) {
      super(...all)
      caches.add(this)
    }
  }

  const wrap = (plugin) => Object.assign((options) => {
    const made = plugin(options)
    for (const one of made.plugins ?? []) {
      const { Once: once } = one
      if (!once || one.postcssPlugin !== 'tailwindcss') continue
      one.Once = (root, helpers) => {
        use(helpers.result.opts.from ?? '', root.source?.input.css ?? root.toString())
        return once(root, helpers)
      }
    }
    return made
  }, plugin)

  return { use, forget, follow, wrap }
}

export const editStyles = (url, read) => {
  if (CACHE.test(url)) return { format: 'commonjs', source: `${read()}\n;module.exports = ${KEEPER}.follow(module.exports)\n` }
  const [, end] = PLUGIN.exec(url) ?? []
  if (end === 'js') return { format: 'commonjs', source: `${read()}\n;module.exports = ${KEEPER}.wrap(module.exports)\n` }
  if (end === 'mjs') return { format: 'module', source: `import own from ${JSON.stringify(`${url}?own`)}\nexport default ${KEEPER}.wrap(own)\n` }
}

export const keepStyles = (script) => {
  const keeper = createKeeper({ claims: join(dirname(script), 'one-dev-server-styles') })
  globalThis[Symbol.for(KEY)] = keeper
  registerHooks({
    load: (url, context, next) => {
      const edited = editStyles(url, () => readFileSync(fileURLToPath(url), 'utf8'))
      return edited ? { ...edited, shortCircuit: true } : next(url, context)
    }
  })
  return keeper
}
