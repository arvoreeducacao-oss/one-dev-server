import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { readStart } from '../src/project.mjs'
import { tempFolder } from './helpers.mjs'

test('a setup finds the packages that another copy has installed', { skip: !registerHooks }, (t) => {
  const root = tempFolder(t)
  const [base, dir] = ['one', 'two'].map((name) => join(root, name))
  const written = join(base, 'node_modules/tool')
  mkdirSync(written, { recursive: true })
  mkdirSync(dir)
  writeFileSync(join(written, 'package.json'), JSON.stringify({ name: 'tool', version: '1.2.3', main: 'index.cjs' }))
  writeFileSync(join(written, 'index.cjs'), "module.exports = 'the tool'\n")
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'shop', oneDevServer: { shared: true, command: 'true', setup: 'node setup.mjs' } }))
  writeFileSync(join(dir, 'setup.mjs'), "import { createRequire } from 'node:module'\nimport tool from 'tool'\nconst require = createRequire(import.meta.url)\nconsole.log([tool, require('tool'), require(require.resolve('tool/package.json')).version].join())\n")
  const { setup, env, modules } = readStart({ name: 'two', dir }, { url: 'http://two.shop.localhost:4400', port: 1, base })
  assert.equal(execFileSync(setup.run[0], setup.run.slice(1), { cwd: dir, env: { ...env, ...modules }, encoding: 'utf8' }).trim(), 'the tool,the tool,1.2.3')
})
