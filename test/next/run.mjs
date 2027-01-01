import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'ods-next-')))
process.env.ONE_DEV_SERVER_HOME = join(root, 'home')
const CLI = fileURLToPath(new URL('../../src/cli.mjs', import.meta.url))
const ods = (cwd, ...args) => execFileSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' }).trim()
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const began = Date.now()
const say = (text) => console.log(`${((Date.now() - began) / 1000).toFixed(1).padStart(6)} s  ${text}`)
const heading = (page) => page.textContent('h1', { timeout: 1000 }).catch(() => '')
const until = async (check, what, most = 60_000) => {
  for (const end = Date.now() + most; Date.now() < end; await wait(200)) if (await check()) return
  throw new Error(`waited too long: ${what}`)
}

const first = join(root, 'one')
mkdirSync(join(first, 'app'), { recursive: true })
mkdirSync(join(root, 'home'))
writeFileSync(join(root, 'home/settings.json'), JSON.stringify({ port: 4400, mostAwake: 3, sleepAfterMinutes: 0.15, sleepWithTabMinutes: 0.15 }))
for (const file of ['package.json', 'package-lock.json']) cpSync(fileURLToPath(new URL(file, import.meta.url)), join(first, file))
writeFileSync(join(first, 'next.config.mjs'), "export default { basePath: '/shop' }\n")
writeFileSync(join(first, 'app/layout.js'), 'export default function Layout({ children }) { return <html lang="en"><body>{children}</body></html> }\n')
writeFileSync(join(first, 'app/button.js'), `'use client'
import { useState } from 'react'
export function Button({ save }) {
  const [count, setCount] = useState(0)
  const [saved, setSaved] = useState('')
  return <><button id="count" onClick={() => setCount(count + 1)}>count {count}</button><button id="save" onClick={async () => setSaved(await save())}>saved {saved}</button></>
}
`)
writeFileSync(join(first, 'app/page.js'), `import { Button } from './button'
async function save() { 'use server'; return 'yes' }
export default function Page() { return <main><h1>copy NAME</h1><Button save={save} /></main> }
`)
mkdirSync(join(first, 'app/old'))
writeFileSync(join(first, 'app/old/route.js'), "export const GET = (request) => Response.redirect(new URL('/shop', request.url))\n")
execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: first, stdio: 'inherit' })
execFileSync('npm', ['audit', 'signatures'], { cwd: first, stdio: 'inherit' })
say(`next ${JSON.parse(readFileSync(join(first, 'node_modules/next/package.json'), 'utf8')).version} is installed`)
const names = ['one', 'two', 'three', 'four']
for (const name of names.slice(1)) cpSync(first, join(root, name), { recursive: true, verbatimSymlinks: true })
for (const name of names) writeFileSync(join(root, name, 'app/page.js'), readFileSync(join(first, 'app/page.js'), 'utf8').replace(/copy \w+/, `copy ${name}`))

const trail = []
const { chromium } = await import(pathToFileURL(join(first, 'node_modules/playwright-core/index.mjs')))
const browser = await chromium.launch({ channel: 'chrome' })
const list = () => JSON.parse(ods(root, 'ls', '--json'))
const stateOf = (name) => list().find((one) => one.id === `${name}.demo`)
const show = () => say(list().map((one) => `${one.id} ${one.state} ${Math.round(one.memory / 1024 ** 2)} MB`).join(' | '))

try {
  const urls = names.map((name) => ods(join(root, name), 'up'))
  assert.equal(urls[0], 'http://one.demo.localhost:4400')
  const open = async (at) => {
    const page = await browser.newPage()
    const note = (text) => trail.push(`${((Date.now() - began) / 1000).toFixed(1)} ${names[at]} ${text}`)
    page.on('pageerror', (error) => note(`error ${error.message}`))
    page.on('console', (message) => note(`console ${message.text().slice(0, 200)}`))
    page.on('websocket', (socket) => { note(`live ${socket.url()}`); socket.on('close', () => note('live closed')) })
    page.on('request', (one) => { if (['document', 'fetch'].includes(one.resourceType())) note(`${one.method()} ${one.url()}`) })
    page.on('response', (one) => { if (['document', 'fetch'].includes(one.request().resourceType())) note(`${one.status()} ${one.url()}`) })
    page.on('requestfailed', (one) => note(`failed ${one.url()} ${one.failure()?.errorText}`))
    await page.goto(`${urls[at]}/shop`, { timeout: 120_000 })
    assert.equal(await page.textContent('h1'), `copy ${names[at]}`)
    return page
  }

  const pages = await Promise.all([0, 1].map(open))
  say('two copies opened together')
  show()

  const [page] = pages
  await until(async () => { await page.click('#count'); return /count [1-9]/.test(await page.textContent('#count')) }, 'the page is alive')
  const before = await page.textContent('#count')
  writeFileSync(join(first, 'app/page.js'), readFileSync(join(first, 'app/page.js'), 'utf8').replace('copy one', 'copy one edited'))
  await until(async () => await heading(page) === 'copy one edited', 'the edit reaches the page')
  assert.equal(await page.textContent('#count'), before)
  assert.equal(await pages[1].textContent('h1'), 'copy two')
  say('an edit reached only its own page, without a reload')
  await page.click('#save')
  await until(async () => await page.textContent('#save') === 'saved yes', 'the server action answers')
  say('a server action works behind the address')
  const moved = await browser.newPage()
  await moved.goto(`${urls[1]}/shop/old`)
  assert.equal(moved.url(), `${urls[1]}/shop`)
  await moved.close()
  say('a redirect stays at the address')

  await until(() => names.slice(0, 2).every((name) => stateOf(name).state === 'asleep'), 'the still pages let the copies sleep')
  show()
  await wait(8000)
  assert.ok(names.slice(0, 2).every((name) => stateOf(name).state === 'asleep'), 'open pages did not wake the copies')
  say('two copies slept with their pages open and stayed asleep')

  ods(first, 'stop')
  ods(first, 'up')
  await wait(7000)
  assert.ok(names.slice(0, 2).every((name) => stateOf(name).state === 'asleep'), 'pages that come back to a new gate wake nobody')
  const third = await open(2)
  writeFileSync(join(root, 'three/app/page.js'), readFileSync(join(root, 'three/app/page.js'), 'utf8').replace('copy three', 'copy three edited'))
  await until(async () => await heading(third) === 'copy three edited', 'live reload works beside pages of sleeping copies', 25_000)
  await third.close()
  writeFileSync(join(root, 'three/app/page.js'), readFileSync(join(root, 'three/app/page.js'), 'utf8').replace('three edited', 'three'))
  say('live reload works beside two pages that wait for sleeping copies')

  const back = Date.now()
  await page.click('#save')
  await until(() => stateOf('one').state === 'awake', 'a click wakes the copy')
  say(`a click woke the copy in ${((Date.now() - back) / 1000).toFixed(1)} s`)
  writeFileSync(join(first, 'app/page.js'), readFileSync(join(first, 'app/page.js'), 'utf8').replace('one edited', 'one again'))
  await until(async () => (await heading(page)) === 'copy one again', 'live reload came back after sleep', 25_000)
  say('live reload came back by itself')
  show()

  for (const at of [1, 2, 3]) await (await open(at)).close()
  assert.ok(list().filter((one) => one.state === 'awake').length <= 3, 'never more than three awake')
  say('four copies opened, never more than three awake')
  show()
} catch (error) {
  console.error(trail.slice(-60).join('\n'))
  for (const name of names) try { console.error(`--- ${name}\n${ods(join(root, name), 'logs')}`) } catch {}
  console.error(readFileSync(join(root, 'home/gate.log'), 'utf8'))
  throw error
} finally {
  await browser.close()
  ods(root, 'stop')
  rmSync(root, { recursive: true, force: true })
}
say('done')
