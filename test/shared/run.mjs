import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { makeProject } from './project.mjs'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'ods-')))
process.env.ONE_DEV_SERVER_HOME = join(root, 'home')
const CLI = fileURLToPath(new URL('../../src/cli.mjs', import.meta.url))
const sh = (cwd, command, ...args) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()
const ods = (cwd, ...args) => sh(cwd, process.execPath, CLI, ...args)
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const began = Date.now()
const now = () => ((Date.now() - began) / 1000).toFixed(1)
const say = (text) => console.log(`${now().padStart(6)} s  ${text}`)
const until = async (check, what, most = 15_000) => {
  const from = Date.now()
  let last
  for (const end = from + most; Date.now() < end; await wait(50)) {
    try { last = await check() } catch (error) { last = error.message }
    if (last === true) return Date.now() - from
  }
  throw new Error(`waited too long: ${what} (last: ${last})`)
}

const main = join(root, 'demo')
mkdirSync(join(root, 'home'), { recursive: true })
writeFileSync(join(root, 'home/settings.json'), JSON.stringify({ port: 4400, sleepAfterMinutes: 5, sleepWithTabMinutes: 5 }))
makeProject(main)
for (const file of ['package.json', 'package-lock.json']) cpSync(fileURLToPath(new URL(file, import.meta.url)), join(main, file))
sh(main, 'npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error')
if (process.env.NEXT_VERSION) sh(main, 'npm', 'install', '--no-save', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error', `next@${process.env.NEXT_VERSION}`)
const version = JSON.parse(readFileSync(join(main, 'node_modules/next/package.json'), 'utf8')).version
say(`next ${version} is installed in one folder only`)
const git = (cwd, ...args) => sh(cwd, 'git', '-c', 'user.name=demo', '-c', 'user.email=demo@example.com', ...args)
git(main, 'init', '-q', '-b', 'main')
git(main, 'add', '-A')
git(main, 'commit', '-qm', 'first')
const dirOf = (name) => (name === 'main' ? main : join(root, name))
const urlOf = (name) => `http://${name}.demo.localhost:4400/shop`
const write = (name, path, text) => { mkdirSync(dirname(join(dirOf(name), path)), { recursive: true }); writeFileSync(join(dirOf(name), path), text) }
const change = (name, path, from, to) => {
  const text = readFileSync(join(dirOf(name), path), 'utf8')
  assert.ok(text.includes(from), `${path} has ${from}`)
  write(name, path, text.replace(from, to))
}
for (const name of ['two', 'three', 'four', 'five', 'six']) git(main, 'worktree', 'add', '-q', '--detach', join(root, name))

const { chromium } = await import(pathToFileURL(join(main, 'node_modules/playwright-core/index.mjs')))
const browser = await chromium.launch({ channel: 'chrome' })
const trail = []
const list = () => JSON.parse(ods(root, 'ls', '--json'))
const rowOf = (name) => list().find((one) => one.id === `${name}.demo`)
const wrong = []
const step = async (what, work) => {
  const from = Date.now()
  const mark = trail.length
  try {
    const said = await work()
    say(`ok    ${what}${said === undefined ? '' : `: ${said}`} (${Date.now() - from} ms)`)
  } catch (error) {
    wrong.push(what)
    say(`WRONG ${what}: ${error.message}`)
    console.log(trail.slice(mark).slice(-25).map((line) => `          ${line}`).join('\n'))
  }
}
const open = async (name, path = '') => {
  const page = await browser.newPage()
  const note = (text) => trail.push(`${now()} ${name} ${text}`)
  page.on('pageerror', (error) => note(`error ${error.message.slice(0, 300)}`))
  page.on('console', (message) => note(`console ${message.text().slice(0, 300)}`))
  page.on('websocket', (socket) => { note(`live ${socket.url()}`); socket.on('close', () => note('live closed')) })
  page.on('response', (one) => { if (['document', 'fetch'].includes(one.request().resourceType())) note(`${one.status()} ${one.url()}`) })
  page.answer = await page.goto(`${urlOf(name)}${path}`, { timeout: 180_000 })
  return page
}
const textOf = (page, id) => page.textContent(`#${id}`, { timeout: 1000 })
const shows = async (page, id, text, most) => until(async () => { const got = await textOf(page, id); return got === text || got }, `#${id} shows "${text}"`, most)
const alive = async (page) => { await until(async () => { await page.click('#count', { timeout: 1000 }); return /count [1-9]/.test(await textOf(page, 'count')) }, 'the page is alive'); return textOf(page, 'count') }
const get = async (name, path = '') => { const said = await fetch(`${urlOf(name)}${path}`, { redirect: 'manual', headers: { connection: 'close' } }); return { code: said.status, text: await said.text(), headers: said.headers } }

const pages = {}
try {
  for (const name of ['main', 'two', 'three', 'four', 'five', 'six']) assert.equal(ods(dirOf(name), 'up'), urlOf(name).replace('/shop', ''))

  await step('the first copy opens', async () => {
    pages.main = await open('main')
    await shows(pages.main, 'name', 'common name')
    assert.equal(await textOf(pages.main, 'greeting'), 'hello')
    assert.equal(await textOf(pages.main, 'engine'), 'the engine of main 19')
    assert.equal(await textOf(pages.main, 'address'), 'http://main.demo.localhost:4400')
    return `the instrumentation ran ${await textOf(pages.main, 'started')} times`
  })
  await step('a copy without node_modules opens beside it, in the same server', async () => {
    assert.ok(!existsSync(join(dirOf('two'), 'node_modules')))
    pages.two = await open('two')
    await shows(pages.two, 'name', 'common name')
    assert.equal(await textOf(pages.two, 'engine'), 'the engine of two 19')
    assert.equal(await textOf(pages.two, 'address'), 'http://two.demo.localhost:4400')
    const [one, two] = [rowOf('main'), rowOf('two')]
    assert.deepEqual([one.shared, two.shared, one.server === two.server, two.copies], [true, true, true, 2])
  })
  await step('styles and client code are there', async () => {
    const style = await pages.two.$eval('#name', (one) => [getComputedStyle(one).color, getComputedStyle(one).borderTopWidth])
    assert.deepEqual(style, ['rgb(16, 32, 48)', '3px'])
    assert.equal(await pages.two.evaluate(() => window.clientWord), 'common client')
  })
  await step('an edit reaches only its own copy', async () => {
    await alive(pages.two)
    change('two', 'src/parts/name.tsx', 'common name', 'the name of two')
    const ms = await shows(pages.two, 'name', 'the name of two')
    await wait(500)
    assert.equal(await textOf(pages.main, 'name'), 'common name')
    return `${ms} ms`
  })
  await step('the next edit keeps the state of the page', async () => {
    await wait(1000)
    const count = await alive(pages.two)
    change('two', 'src/parts/name.tsx', 'the name of two', 'the second name of two')
    const ms = await shows(pages.two, 'name', 'the second name of two')
    assert.equal(await textOf(pages.two, 'count'), count)
    return `${ms} ms`
  })
  await step('a client file changes only in its copy', async () => {
    change('two', 'src/parts/step.ts', 'step = 1', 'step = 100')
    await until(async () => { await pages.two.click('#count', { timeout: 1000 }); return /count \d*00/.test(await textOf(pages.two, 'count')) || await textOf(pages.two, 'count') }, 'two counts by hundreds')
    await pages.main.click('#count')
    assert.match(await textOf(pages.main, 'count'), /^count \d$/)
  })
  await step('the main copy can change a shared file too', async () => {
    change('main', 'src/parts/name.tsx', 'common name', 'the name of main')
    const ms = await shows(pages.main, 'name', 'the name of main')
    assert.equal(await textOf(pages.two, 'name'), 'the second name of two')
    pages.three = await open('three')
    await shows(pages.three, 'name', 'common name')
    return `${ms} ms`
  })
  await step('a change in the layout', async () => {
    change('three', 'src/parts/shell.tsx', 'data-shell="common"', 'data-shell="three"')
    const shell = (page) => page.$eval('#shell', (one) => one.dataset.shell)
    const ms = await until(async () => (await shell(pages.three)) === 'three', 'three shows its shell')
    assert.equal(await shell(pages.main), 'common')
    return `${ms} ms`
  })
  await step('a new Tailwind class', async () => {
    change('three', 'src/parts/name.tsx', '<>common name</>', '<span id="inner" className="pt-[13px]">three</span>')
    await until(async () => (await pages.three.$eval('#inner', (one) => getComputedStyle(one).paddingTop)) === '13px', 'the class has a style')
  })
  await step('broken code in one copy leaves the others alone', async () => {
    write('two', 'src/parts/name.tsx', 'export const Name = () => <>broken\n')
    await until(async () => (await get('two')).code === 500, 'two answers 500')
    for (let turn = 0; turn < 5; turn += 1) for (const name of ['main', 'three']) assert.equal((await get(name)).code, 200, name)
    change('main', 'src/parts/name.tsx', 'the name of main', 'main while two is broken')
    await shows(pages.main, 'name', 'main while two is broken')
    assert.equal(await pages.main.$$eval('nextjs-portal', (all) => all.some((one) => one.shadowRoot?.querySelector('[role="dialog"]'))), false)
    write('two', 'src/parts/name.tsx', 'export const Name = () => <>two works again</>\n')
    await shows(pages.two, 'name', 'two works again', 15_000).catch(async () => { await pages.two.reload(); await shows(pages.two, 'name', 'two works again') })
  })
  await step('a new page exists only in its copy', async () => {
    write('two', 'src/app/fresh/page.tsx', "export default function Fresh() { return <h1 id=\"name\">fresh</h1> }\n")
    const ms = await until(async () => { const { code } = await get('two', '/fresh'); return code === 200 || code }, 'the page answers')
    assert.equal((await get('main', '/fresh')).code, 404)
    rmSync(join(dirOf('two'), 'src/app/fresh'), { recursive: true })
    await until(async () => { const { code } = await get('two', '/fresh'); return code === 404 || code }, 'the page is gone')
    return `${ms} ms`
  })
  await step('an unknown address shows the missing page of the project', async () => {
    for (const path of ['/nothing/here', '/hidden/x']) {
      const said = await get('main', path)
      assert.equal(said.code, 404)
      assert.match(said.text, /our own missing page/)
    }
  })
  await step('files of public belong to each copy', async () => {
    write('two', 'public/word.txt', 'the word of two\n')
    write('two', 'public/only.txt', 'only two\n')
    assert.equal((await get('two', '/word.txt')).text, 'the word of two\n')
    assert.equal((await get('main', '/word.txt')).text, 'the common word\n')
    assert.equal((await get('two', '/only.txt')).text, 'only two\n')
    assert.equal((await get('main', '/only.txt')).code, 404)
    assert.equal((await get('two', '/made.txt')).text, 'made by the setup')
    for (const name of ['main', 'two']) assert.equal((await get(name, '/_next/image?url=%2Fshop%2Fdot.png&w=64&q=75')).code, 200, `image of ${name}`)
  })
  await step('the proxy, the messages and the client start belong to each copy', async () => {
    change('two', 'src/lib/mark.ts', 'common mark', 'mark of two')
    change('two', 'messages/en.json', 'hello', 'hello from two')
    change('two', 'src/lib/client-word.ts', 'common client', 'client of two')
    await until(async () => { const mark = (await get('two', '/other')).headers.get('x-mark'); return mark === 'mark of two /other' || mark }, 'two has its mark')
    assert.equal((await get('main', '/other')).headers.get('x-mark'), 'common mark /other')
    await until(async () => (await get('two')).text.includes('hello from two'), 'two has its message')
    assert.ok(!(await get('main')).text.includes('hello from two'))
    const page = await open('two')
    await until(async () => { const word = await page.evaluate(() => window.clientWord); return word === 'client of two' || word }, 'two has its client word')
    await page.close()
    const other = await open('main')
    assert.equal(await other.evaluate(() => window.clientWord), 'common client')
    await other.close()
  })
  await step('a broken proxy, message or client start leaves the other copies alone', async () => {
    const name = readFileSync(join(main, 'src/parts/name.tsx'), 'utf8')
    for (const [path, text, what, address] of [
      ['src/lib/mark.ts', 'export const mark = (\n', 'broken code in the proxy', '/other'],
      ['src/lib/mark.ts', 'export const other = 1\n', 'a missing export in the proxy', '/other'],
      ['messages/en.json', '{ "home":\n', 'a broken message', ''],
      ['src/i18n/request.ts', 'export default (\n', 'broken code in the start of the messages', ''],
      ['src/lib/client-word.ts', 'export const word = (\n', 'a broken client start', '']
    ]) {
      const before = readFileSync(join(dirOf('two'), path), 'utf8')
      write('two', path, text)
      await until(async () => { const { code } = await get('two', address); return code === 500 || code }, `two answers 500 with ${what}`)
      for (let turn = 0; turn < 3; turn += 1) for (const other of ['main', 'three']) {
        const said = await get(other, '/other')
        assert.equal(said.code, 200, `${other} beside ${what}`)
        assert.equal(said.headers.get('x-mark'), 'common mark /other')
      }
      if (path.endsWith('.json')) assert.match((await get('main', '/late')).text, /late (<!-- -->)?hello/)
      write('main', 'src/parts/name.tsx', `export const Name = () => <>main beside ${what}</>\n`)
      await shows(pages.main, 'name', `main beside ${what}`)
      assert.equal(await pages.main.$$eval('nextjs-portal', (all) => all.some((one) => one.shadowRoot?.querySelector('[role="dialog"]'))), false, what)
      write('two', path, before)
      await until(async () => { const { code } = await get('two', address); return code === 200 || code }, `two answers again after ${what}`)
    }
    write('main', 'src/parts/name.tsx', name)
    await shows(pages.main, 'name', 'main while two is broken')
  })
  await step('a server action, a redirect, a link and a parameter', async () => {
    await pages.three.click('#save')
    await shows(pages.three, 'save', 'saved yes')
    const moved = await open('three', '/old')
    assert.equal(moved.url(), `${urlOf('three')}/other`)
    await moved.click('#home')
    await shows(moved, 'greeting', 'hello')
    assert.equal(moved.url(), urlOf('three'))
    await moved.close()
    assert.match((await get('three', '/items/7')).text, /item (<!-- -->)?7/)
    assert.equal(JSON.parse((await get('three', '/api/who')).text).host, 'three.demo.localhost:4400')
    assert.equal((await get('three', '/favicon.ico')).code, 200)
    assert.equal(JSON.parse((await get('three', '/manifest.webmanifest')).text).name, 'demo')
  })
  await step('copies that open together', async () => {
    const answers = await Promise.all(['four', 'five'].flatMap((name) => ['', '/other', '/items/1'].map((path) => get(name, path))))
    assert.deepEqual(answers.map((one) => one.code), [200, 200, 200, 200, 200, 200])
  })
  await step('Tailwind reads the files of the copies, and nothing that Next.js wrote', async () => {
    const [key] = readdirSync(join(main, '.one-dev-server')).filter((one) => existsSync(join(main, '.one-dev-server', one, '.next')))
    writeFileSync(join(main, '.one-dev-server', key, '.next/dev/seen.js'), "'pt-[77px]'\n")
    write('four', 'src/parts/name.tsx', 'export const Name = () => <span id="inner" className="pt-[17px]">four</span>\n')
    pages.four = await open('four')
    pages.five = await open('five')
    await until(async () => (await pages.four.$eval('#inner', (one) => getComputedStyle(one).paddingTop)) === '17px', 'the class has a style')
    const sheet = await pages.four.$eval('link[rel=stylesheet]', (one) => one.href)
    assert.doesNotMatch(await (await fetch(sheet)).text(), /77px/)
  })
  const marked = (name, mark) => until(() => pages[name].evaluate(() => getComputedStyle(document.body).getPropertyValue('--mark')).then((got) => got === mark || got), `${name} has the style ${mark}`)
  const mark = (name, text) => write(name, 'src/app/more.css', `.framed { border: 3px solid rgb(1, 2, 3) }\nbody { --mark:${text} }\n`)
  await step('every copy saves its styles at the same time', async () => {
    const all = ['main', 'two', 'three', 'four', 'five']
    const times = []
    await pages.two.reload()
    for (let turn = 1; turn <= 4; turn += 1) {
      for (const name of all) mark(name, `${name}-${turn}`)
      times.push(Math.max(...await Promise.all(all.map((name) => marked(name, `${name}-${turn}`)))))
    }
    write('main', 'src/app/more.css', '.framed { border: 3px solid rgb(1, 2, 3) }\n')
    return `${times.join(' ')} ms`
  })
  const reload = (name) => pages[name].reload({ waitUntil: 'commit' }).catch((error) => { if (!/ERR_ABORTED|Not attached/.test(error.message)) throw error })
  await step('a page that opens while an edit compiles has the edit', async () => {
    for (let turn = 1; turn <= 4; turn += 1) {
      mark('four', `late-${turn}`)
      await wait(turn * 15)
      await reload('four')
      await marked('four', `late-${turn}`)
    }
  })
  await step('an edit that comes while a page connects reaches the page', async () => {
    for (const [turn, pause] of [0, 15, 40, 90, 200, 600, 1100].entries()) {
      const live = pages.five.waitForEvent('websocket')
      await reload('five')
      await live
      await wait(pause)
      mark('five', `young-${turn}`)
      await marked('five', `young-${turn}`)
    }
  })
  await step('a copy with another config has its own server', async () => {
    change('six', 'next.config.ts', "destination: '/other'", "destination: '/items/6'")
    sh(dirOf('six'), 'ln', '-s', join(main, 'node_modules'), 'node_modules')
    assert.equal((await get('six', '/old')).headers.get('location'), '/shop/items/6')
    assert.notEqual(rowOf('six').server, rowOf('main').server)
  })
  await step('the log speaks of the files of the copy', async () => {
    write('five', 'src/parts/name.tsx', 'export const Name = () => <>broken\n')
    await until(async () => (await get('five')).code === 500, 'five answers 500')
    await until(() => ods(dirOf('five'), 'logs').includes('src/parts/name.tsx'), 'the log has the file')
    assert.doesNotMatch(ods(dirOf('five'), 'logs'), /v\/[\w.]+\/src\/parts\/name\.tsx/)
    git(dirOf('five'), 'checkout', '-q', '--', '.')
    await until(async () => { const { code } = await get('five'); return code === 200 || code }, 'five is well again')
  })
  await step('a dead server comes back by itself', async () => {
    const pid = sh(root, 'sh', '-c', "ps -axo pid=,command= | grep '[n]ext-server' | head -1").split(' ')[0]
    process.kill(Number(pid), 'SIGKILL')
    const ms = await until(async () => { const { code } = await get('main'); return code === 200 || code }, 'main answers', 60_000)
    assert.match((await get('two')).text, /two works again/)
    return `${ms} ms`
  })
  await step('a folder that is gone leaves the server alive', async () => {
    git(main, 'worktree', 'remove', '--force', join(root, 'four'))
    await until(async () => !list().some((one) => one.id === 'four.demo'), 'four is forgotten')
    assert.equal((await get('main')).code, 200)
  })
  await step('asleep and awake again', async () => {
    ods(main, 'stop')
    for (const name of ['two', 'main']) ods(dirOf(name), 'up')
    const from = Date.now()
    assert.match((await get('two')).text, /two works again/)
    const ms = Date.now() - from
    assert.match((await get('main')).text, /main while two is broken/)
    return `${ms} ms`
  })
  await step('nothing is installed or written beside the project', async () => {
    for (const key of readdirSync(join(main, '.one-dev-server'), { withFileTypes: true }).filter((one) => one.isDirectory())) for (const path of ['node_modules', 'package-lock.json']) assert.ok(!existsSync(join(main, '.one-dev-server', key.name, path)), `${key.name}/${path}`)
  })
  await step('nothing appears in git', async () => assert.equal(git(main, 'status', '--porcelain').split('\n').filter((line) => !/src\/parts\/name\.tsx/.test(line)).join(), ''))
  say(list().map((one) => `${one.id} ${one.state} ${one.server} ${Math.round(one.memory / 1024 ** 2)} MB ${one.note}`).join(' | '))
} finally {
  if (wrong.length || process.exitCode) {
    console.log(`--- every page\n${trail.slice(-600).join('\n')}`)
    try { console.log(readFileSync(join(root, 'home/gate.log'), 'utf8').slice(-4000)) } catch {}
    for (const file of execFileSync('sh', ['-c', `ls ${join(root, 'home/logs')}`], { encoding: 'utf8' }).trim().split('\n')) console.log(`--- ${file}\n${readFileSync(join(root, 'home/logs', file), 'utf8').split('\n').filter((line) => !/^ GET .* 200 /.test(line)).map((line) => line.slice(0, 400)).join('\n').slice(0, 30_000)}`)
    for (const file of readdirSync(tmpdir()).filter((one) => one.startsWith('next-panic'))) console.log(`--- ${file}\n${readFileSync(join(tmpdir(), file), 'utf8').slice(0, 6000)}`)
  }
  await browser.close()
  ods(root, 'stop')
}
if (wrong.length) throw new Error(`${wrong.length} wrong: ${wrong.join('; ')}`)
rmSync(root, { recursive: true, force: true })
say('done')
