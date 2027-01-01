import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { tempFolder } from './helpers.mjs'

const run = promisify(execFile)
const EDITS = JSON.stringify(new URL('../src/shared/edits.mjs', import.meta.url).href)

test('a module is edited while it loads, and an imported module can ask for another one twice', async (t) => {
  const dir = tempFolder(t)
  const put = (path, body) => writeFileSync(join(dir, path), body)
  put('hook.mjs', `import { editModules } from ${EDITS}\neditModules((path, text) => path.endsWith('/price.cjs') ? text.replace('1', '2') : undefined)\n`)
  put('price.cjs', 'exports.price = 1\n')
  put('cart.cjs', "exports.total = require('./price.cjs').price * 10\n")
  put('shop.cjs', "const { price } = require('./price.cjs')\nconst { total } = require('./cart.cjs')\nmodule.exports = [price, total, require('./price.cjs').price]\n")
  put('run.mjs', "console.log(JSON.stringify((await import('./shop.cjs')).default))\n")
  const ask = async (...args) => JSON.parse((await run(process.execPath, [...args, 'run.mjs'], { cwd: dir })).stdout)
  assert.deepEqual(await ask(), [1, 10, 1])
  assert.deepEqual(await ask('--import', './hook.mjs'), [2, 20, 2])
})
