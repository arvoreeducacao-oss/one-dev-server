import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { createKeeper } from '../src/shared/styles.mjs'

const run = promisify(execFile)
const STYLES = JSON.stringify(new URL('../src/shared/styles.mjs', import.meta.url).href)

const CACHE = `class Cache {
  constructor() { this.all = new Map() }
  has(key) { return this.all.has(key) }
  get(key) { return this.all.get(key) }
  set(key, value) { this.all.set(key, value) }
  delete(key) { return this.all.delete(key) }
  [Symbol.iterator]() { return this.all[Symbol.iterator]() }
}
module.exports = Cache
`

const PLUGIN = `const cache = new Cache({ maxSize: 50 })
const plugin = (options = {}) => ({
  postcssPlugin: '@tailwindcss/postcss',
  plugins: [{ postcssPlugin: 'first' }, {
    postcssPlugin: 'tailwindcss',
    Once (root, { result }) {
      const key = result.opts.from + '::false'
      if (!cache.has(key)) cache.set(key, { mtimes: new Map(), made: '' })
      const one = cache.get(key)
      if (one.mtimes.get('input') !== 1) { one.mtimes.set('input', 1); one.made = root.source.input.css }
      result.said = one.made
    }
  }]
})
plugin.postcss = true
`

const project = (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ods-styles-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const put = (path, body) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), body) }
  put('node_modules/@alloc/quick-lru/package.json', '{"name":"@alloc/quick-lru","main":"index.js"}')
  put('node_modules/@alloc/quick-lru/index.js', CACHE)
  put('node_modules/@tailwindcss/postcss/package.json', '{"name":"@tailwindcss/postcss","exports":{".":{"import":"./dist/index.mjs","require":"./dist/index.js"}}}')
  put('node_modules/@tailwindcss/postcss/dist/index.mjs', `import Cache from '@alloc/quick-lru'\n${PLUGIN}export { plugin as default }\n`)
  put('node_modules/@tailwindcss/postcss/dist/index.js', `const Cache = require('@alloc/quick-lru')\n${PLUGIN}module.exports = plugin\n`)
  put('all.css', '')
  return dir
}

for (const [kind, load] of [['import', "(await import('@tailwindcss/postcss')).default"], ['require', "createRequire(join(process.cwd(), 'x.js'))('@tailwindcss/postcss')"]]) {
  test(`a new text is never answered with the old styles (${kind})`, async (t) => {
    const dir = project(t)
    writeFileSync(join(dir, 'run.mjs'), `
      import { createRequire } from 'node:module'
      import { join } from 'node:path'
      import { keepStyles } from ${STYLES}
      if (process.argv[2] === 'kept') keepStyles(join(process.cwd(), 'build/worker.js'))
      const plugin = ${load}
      const [, { Once: once }] = plugin().plugins
      const say = (css) => { const result = { opts: { from: 'all.css' } }; once({ source: { input: { css } } }, { result }); return result.said }
      console.log(JSON.stringify([plugin.postcss, say('one'), say('two'), say('two')]))
    `)
    const ask = async (how) => JSON.parse((await run(process.execPath, ['run.mjs', how], { cwd: dir })).stdout)
    assert.deepEqual(await ask('plain'), [true, 'one', 'one', 'one'])
    assert.deepEqual(await ask('kept'), [true, 'one', 'two', 'two'])
    assert.equal(readdirSync(join(dir, 'build/one-dev-server-styles')).length, 1)
  })
}

test('a style stays in one worker, and a style nobody uses leaves it', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const dir = project(t)
  const from = join(dir, 'all.css')
  const open = (owner, keeps) => {
    const keeper = createKeeper({ claims: join(dir, 'claims'), rests: 20, keeps, owner })
    const Cache = keeper.follow(class extends Map {})
    const cache = new Cache()
    const use = (path, text) => { cache.set(`${path}::false`, { mtimes: new Map([[path, 1]]) }); keeper.use(path, text) }
    return { cache, use, forget: keeper.forget }
  }
  const rest = () => t.mock.timers.tick(30)
  const one = open('1')
  const two = open('2')
  one.use(from, 'a')
  two.use(from, 'a')
  assert.equal(one.forget(), false)
  rest()
  assert.equal(one.forget(), true)
  assert.equal(two.forget(), false)
  assert.deepEqual([one.cache.size, two.cache.size], [0, 1])
  rmSync(from)
  rest()
  assert.equal(two.forget(), true)
  assert.equal(two.cache.size, 0)
  const brief = open('3', 10)
  writeFileSync(from, '')
  brief.use(from, 'a')
  rest()
  assert.equal(brief.forget(), true)
})
