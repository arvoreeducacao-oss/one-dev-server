import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'one-dev-server-any-')))
process.env.ONE_DEV_SERVER_HOME = join(root, 'home')
const CLI = fileURLToPath(new URL('../../src/cli.mjs', import.meta.url))
const run = (cwd, ...args) => execFileSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' }).trim()
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const began = Date.now()
const say = (text) => console.log(`${((Date.now() - began) / 1000).toFixed(1).padStart(6)} s  ${text}`)
const until = async (check, what, most = 60_000) => {
  for (const end = Date.now() + most; Date.now() < end; await wait(200)) if (await check()) return
  throw new Error(`waited too long: ${what}`)
}
const here = (name) => fileURLToPath(new URL(name, import.meta.url))
const folder = (name) => JSON.parse(readFileSync(here(name), 'utf8'))

mkdirSync(join(root, 'home'))
writeFileSync(join(root, 'home/settings.json'), JSON.stringify({ port: 4400, mostAwake: 2, sleepAfterMinutes: 0.1, sleepWithTabMinutes: 0.1 }))
for (const file of ['package.json', 'package-lock.json']) cpSync(here(file), join(root, file))
execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: root, stdio: 'inherit' })
execFileSync('npm', ['audit', 'signatures'], { cwd: root, stdio: 'inherit' })
const { dependencies } = folder('package.json')
say(`nest ${dependencies['@nestjs/core']} and vite ${dependencies.vite} are installed`)

const nest = join(root, 'api')
mkdirSync(join(nest, 'src'), { recursive: true })
writeFileSync(join(nest, 'package.json'), JSON.stringify({ name: 'api', oneDevServer: { command: 'nest start --watch', env: { PORT: '{port}' } } }))
writeFileSync(join(nest, 'nest-cli.json'), JSON.stringify({ sourceRoot: 'src' }))
writeFileSync(join(nest, 'tsconfig.json'), JSON.stringify({ compilerOptions: { module: 'commonjs', target: 'es2022', outDir: 'dist', rootDir: 'src', experimentalDecorators: true, emitDecoratorMetadata: true, esModuleInterop: true, skipLibCheck: true, types: ['node'] }, include: ['src'] }))
writeFileSync(join(nest, 'src/main.ts'), `import 'reflect-metadata'
import { Controller, Get, Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
@Controller() class Home { @Get() say() { return 'first answer' } }
@Module({ controllers: [Home] }) class App {}
NestFactory.create(App).then((app) => app.listen(process.env.PORT ?? 3000))
`)

const vite = join(root, 'page')
mkdirSync(vite)
writeFileSync(join(vite, 'package.json'), JSON.stringify({ name: 'page', type: 'module', oneDevServer: { command: 'vite --port {port} --strictPort' } }))
writeFileSync(join(vite, 'index.html'), '<!doctype html><h1></h1><script type="module" src="/main.js"></script>\n')
writeFileSync(join(vite, 'main.js'), "document.querySelector('h1').textContent = 'first page'\nimport.meta.hot.accept()\n")

const list = () => JSON.parse(run(root, 'ls', '--json'))
const stateOf = (url) => list().find((one) => one.url === url).state
const nestProcesses = () => execFileSync('ps', ['-A', '-o', 'args='], { encoding: 'utf8' }).split('\n').filter((one) => one.includes(nest) || /nest start --watch/.test(one))
const { chromium } = await import(pathToFileURL(join(root, 'node_modules/playwright-core/index.mjs')))
const browser = await chromium.launch({ channel: 'chrome' })
const urls = {}

try {
  urls.nest = run(nest, 'up')
  urls.vite = run(vite, 'up')
  const page = await browser.newPage()
  const text = async () => (await page.goto(urls.nest, { timeout: 120_000 })).text()

  assert.equal(await text(), 'first answer')
  say('NestJS answers at its address')
  writeFileSync(join(nest, 'src/main.ts'), readFileSync(join(nest, 'src/main.ts'), 'utf8').replace('first answer', 'second answer'))
  await until(async () => await text().catch(() => '') === 'second answer', 'the NestJS watcher restarts behind the same address')
  say('an edit restarted NestJS behind the same address')

  await page.goto(urls.vite, { timeout: 60_000 })
  await page.waitForFunction(() => document.querySelector('h1').textContent === 'first page')
  await page.evaluate(() => { window.untouched = true })
  await wait(500)
  writeFileSync(join(vite, 'main.js'), readFileSync(join(vite, 'main.js'), 'utf8').replace('first page', 'second page'))
  await page.waitForFunction(() => document.querySelector('h1').textContent === 'second page')
  assert.equal(await page.evaluate(() => window.untouched), true)
  say('an edit reached the Vite page without a reload')

  await until(() => stateOf(urls.nest) === 'asleep' && stateOf(urls.vite) === 'asleep', 'both sleep')
  await until(() => nestProcesses().length === 0, 'no NestJS process is left', 5000)
  say('both slept and no process was left')
  await wait(4000)
  assert.equal(stateOf(urls.vite), 'asleep')
  say('the open Vite page did not wake its copy')

  assert.equal(await text(), 'second answer')
  say('NestJS opened again')
} catch (error) {
  for (const dir of [nest, vite]) try { console.error(run(dir, 'logs')) } catch {}
  console.error(readFileSync(join(root, 'home/gate.log'), 'utf8'))
  throw error
} finally {
  await browser.close()
  run(root, 'stop')
  rmSync(root, { recursive: true, force: true })
}
say('done')
