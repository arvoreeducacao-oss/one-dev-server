import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { test } from 'node:test'
import { importsOf } from '../src/shared/imports.mjs'
import { createStore } from '../src/shared/store.mjs'
import { isTailwindEntry, withSources } from '../src/shared/tailwind.mjs'
import { readTsconfig } from '../src/shared/tsconfig.mjs'
import { tempFolder } from './helpers.mjs'

const ALIASES = [{ start: '@/', end: '', whole: false, to: 'src/*' }]
const ROUTE = /^src\/app\/(?:.*\/)?(page|layout)\.tsx$/
const write = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text) }

const open = (t, { copies = 3, files }) => {
  const root = tempFolder(t)
  const out = join(root, 'out')
  const names = Array.from({ length: copies }, (_, at) => `c${at}`)
  for (const name of names) for (const [path, text] of Object.entries(files)) write(join(root, name, path), text)
  const moves = []
  const store = createStore({
    out,
    base: join(root, 'c0'),
    aliases: ALIASES,
    rootsOf: (all) => [...all].filter((path) => ROUTE.test(path)),
    routeOf: (path) => (ROUTE.test(path) ? path.slice('src/app/'.length) : null),
    onMove: async (name, paths) => { moves.push([name, ...paths]) }
  })
  return { root, out, names, store, moves, dirOf: (name) => join(root, name) }
}

const plain = (text) => text.replace(' source(none)', '').replace(/\n\n@source "[\s\S]*$/, '\n')
const sourcesIn = ({ out }, label) => {
  const at = join(out, 'v', label, 'src/styles/all.css')
  return [...readFileSync(at, 'utf8').matchAll(/@source "([^"]+)";/g)].map(([, way]) => relative(join(out, 'v'), resolve(dirname(at), way)))
}
const withoutWays = (text) => text.replace(/(['"`(])(@\/|\.\.?\/)[^'"`)\n]*(['"`)])/g, '$1way$3')

const check = ({ out, names, store, dirOf }) => {
  for (const name of names) {
    const copy = store.copies.get(name)
    if (!copy) continue
    for (const file of copy.files.values()) {
      const at = join(out, 'v', file.label, file.path)
      const real = readFileSync(join(dirOf(name), file.path), 'utf8')
      const made = readFileSync(at, 'utf8')
      assert.equal(withoutWays(plain(made)), withoutWays(real), `${name} sees its own ${file.path}`)
      const ways = importsOf(made, file.path, ALIASES)
      for (const [i, targets] of file.targets.entries()) {
        for (const target of targets) {
          const label = copy.files.get(target).label
          const start = resolve(dirname(at), ways[i].spec.split('${')[0])
          assert.ok(join(out, 'v', label, target).startsWith(start), `${name}: ${file.path} leads to its own ${target}`)
        }
      }
    }
    for (const [link, to] of copy.links) assert.equal(join(dirname(link), readlinkSync(join(out, link))), to)
    const linked = readdirSync(join(out, 'app', name), { recursive: true, withFileTypes: true }).filter((one) => one.isSymbolicLink())
    assert.equal(linked.length, copy.links.size, `${name} has only its own routes`)
  }
  for (const [place, who] of store.users) assert.ok(who.size > 0 && existsSync(join(out, 'v', place)), place)
  const all = existsSync(join(out, 'v')) ? readdirSync(join(out, 'v'), { recursive: true, withFileTypes: true }).filter((one) => one.isFile()) : []
  assert.equal(all.length, store.users.size, 'no file is left behind')
}

const FILES = {
  'src/app/layout.tsx': "import '@/styles/all.css'\nimport { Shell } from '@/parts/shell'\nexport default Shell\n",
  'src/app/page.tsx': "import { One } from '../parts/one'\nimport type { Kind } from '../parts/kind'\nexport default () => <One />\n",
  'src/app/two/page.tsx': "import {\n  // the second part\n  Two,\n} from '@/parts/two'\nexport default () => <Two />\n",
  'src/parts/shell.tsx': "export const Shell = ({ children }) => children\n",
  'src/parts/one.tsx': "import { help } from './help'\nexport const One = () => help()\n",
  'src/parts/two.tsx': "import { help } from './help'\nexport const Two = () => help(import('./late'))\n",
  'src/parts/late.tsx': "const old = require('./old.js')\nexport const words = (name: string) => import(`../words/${name}.json`)\n",
  'src/parts/old.js': "module.exports = 1\n",
  'src/parts/help.ts': "import { back } from './back'\nexport const help = () => back\n",
  'src/parts/back.ts': "import { help } from './help'\nexport const back = () => help\n",
  'src/words/en.json': '{ "hi": "hi" }\n',
  'src/words/pt.json': '{ "hi": "oi" }\n',
  'src/styles/all.css': "@import 'tailwindcss';\n@import './more.css';\n@source '../parts';\n@source '../../node_modules/kit/dist';\n",
  'src/styles/more.css': "a { background: url(./dot.svg) }\n",
  'src/styles/dot.svg': '<svg/>\n',
  'src/parts/kind.ts': 'export type Kind = string\n',
  'src/parts/nobody.ts': 'export const nobody = 1\n'
}

test('equal copies share every file, and nothing that no route uses is written', async (t) => {
  const place = open(t, { files: FILES })
  for (const name of place.names) await place.store.sync(name, place.dirOf(name))
  check(place)
  assert.deepEqual(readdirSync(join(place.out, 'v')).filter((one) => readdirSync(join(place.out, 'v', one)).length), ['c0'])
  assert.equal(place.store.labelOf('c0', 'src/parts/nobody.ts'), undefined)
  assert.equal(place.store.labelOf('c0', 'src/parts/kind.ts'), undefined)
  const css = readFileSync(join(place.out, 'v/c0/src/styles/all.css'), 'utf8')
  assert.match(css, /@source '\.\.\/\.\.\/\.\.\/\*\/src\/parts'/)
  assert.equal(resolve(place.out, 'v/c0/src/styles', css.match(/'([^']*kit\/dist)'/)[1]), join(place.dirOf('c0'), 'node_modules/kit/dist'))
  assert.equal(relative('app', [...place.store.copies.get('c1').links.keys()][0]).split('/')[0], 'c1')
})

test('an edit moves only the changed file and what uses it, and only for its copy', async (t) => {
  const place = open(t, { files: FILES })
  const { store, dirOf, moves } = place
  for (const name of place.names) await store.sync(name, dirOf(name))
  write(join(dirOf('c1'), 'src/parts/two.tsx'), FILES['src/parts/two.tsx'].replace('help(', 'help(1, '))
  const first = await store.sync('c1', dirOf('c1'), ['src/parts/two.tsx'])
  assert.equal(first.written, 2)
  assert.deepEqual(moves, [['c1', 'c1/two/page.tsx']])
  assert.equal(store.labelOf('c1', 'src/parts/two.tsx'), 'c1')
  assert.equal(store.labelOf('c1', 'src/parts/help.ts'), 'c0')
  assert.equal(store.labelOf('c0', 'src/parts/two.tsx'), 'c0')
  check(place)
  write(join(dirOf('c1'), 'src/parts/two.tsx'), FILES['src/parts/two.tsx'].replace('help(', 'help(2, '))
  const second = await store.sync('c1', dirOf('c1'), ['src/parts/two.tsx'])
  assert.deepEqual([second.written, second.moved], [1, 0])
  check(place)
})

test('a file that came back to the common version is shared again', async (t) => {
  const place = open(t, { files: FILES })
  const { store, dirOf } = place
  for (const name of place.names) await store.sync(name, dirOf(name))
  write(join(dirOf('c1'), 'src/parts/help.ts'), 'export const help = 1\n')
  await store.sync('c1', dirOf('c1'))
  assert.equal(store.labelOf('c1', 'src/parts/help.ts'), 'c1')
  write(join(dirOf('c1'), 'src/parts/help.ts'), FILES['src/parts/help.ts'])
  await store.sync('c1', dirOf('c1'))
  check(place)
  assert.deepEqual(readdirSync(join(place.out, 'v'), { recursive: true, withFileTypes: true }).filter((one) => one.isFile() && one.parentPath.includes('/v/c1')), [])
})

test('a copy that leaves takes its own files and no other', async (t) => {
  const place = open(t, { files: FILES })
  const { store, dirOf } = place
  for (const name of place.names) await store.sync(name, dirOf(name))
  write(join(dirOf('c2'), 'src/parts/shell.tsx'), 'export const Shell = () => null\n')
  await store.sync('c2', dirOf('c2'), ['src/parts/shell.tsx'])
  store.leave('c0')
  check(place)
  store.leave('c2')
  check(place)
  store.leave('c1')
  assert.equal(store.users.size, 0)
  check(place)
})

test('an import that leaves the project folder is refused', async (t) => {
  const place = open(t, { files: { ...FILES, 'src/app/page.tsx': "import { x } from '../../../shared/x'\nexport default x\n" } })
  await assert.rejects(place.store.sync('c0', place.dirOf('c0')), (error) => error.apart && /outside the project folder/.test(error.message))
})

test('hundreds of random edits never mix two copies', async (t) => {
  let seed = 7
  const random = (most) => { seed = (Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9e3779b9) >>> 0; return ((seed ^ (seed >>> 13)) >>> 0) % most }
  const count = 60
  const files = { 'src/app/layout.tsx': "import '../parts/p0'\nexport default 1\n" }
  for (let at = 0; at < 6; at += 1) files[`src/app/r${at}/page.tsx`] = `import '@/parts/p${at * 9}'\nexport default ${at}\n`
  for (let at = 0; at < count; at += 1) files[`src/parts/p${at}.ts`] = `${Array.from({ length: random(4) }, () => `import '${random(2) ? './' : '@/parts/'}p${random(count)}'`).join('\n')}\nexport const v${at} = 1\n`
  const place = open(t, { copies: 4, files })
  const { store, dirOf, names } = place
  for (const name of names) await store.sync(name, dirOf(name))
  check(place)
  for (let turn = 0; turn < 300; turn += 1) {
    const name = names[random(names.length)]
    const path = `src/parts/p${random(count)}.ts`
    const at = join(dirOf(name), path)
    const act = random(20)
    if (act === 0) { store.leave(name); await store.sync(name, dirOf(name)); continue }
    if (act === 1) { rmSync(at, { force: true }); await store.sync(name, dirOf(name)); continue }
    if (act === 2) { write(at, files[path]); await store.sync(name, dirOf(name)); continue }
    const before = existsSync(at) ? readFileSync(at, 'utf8') : files[path]
    write(at, `${act < 6 ? `import './p${random(count)}'\n` : ''}${before}const t${turn} = ${turn}\n`)
    await store.sync(name, dirOf(name), [path])
    if (turn % 5 === 0) check(place)
  }
  check(place)
})

test('tsconfig paths are read with comments, extends and baseUrl', (t) => {
  const dir = tempFolder(t)
  write(join(dir, 'base.json'), '{ "compilerOptions": { "jsx": "preserve", "paths": { "@/*": ["./src/*"], "#lib": ["./lib/index.ts"] } } }')
  write(join(dir, 'tsconfig.json'), '{\n  // the rest comes from base\n  "extends": "./base",\n  "compilerOptions": { "strict": true, /* one */ },\n}')
  const { aliases, settings } = readTsconfig(dir)
  assert.deepEqual(aliases.map(({ start, to }) => [start, to]), [['#lib', 'lib/index.ts'], ['@/', 'src/*']])
  assert.deepEqual(settings.compilerOptions, { jsx: 'preserve', strict: true })
  write(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "baseUrl": "src" } }')
  assert.deepEqual(readTsconfig(dir).aliases, [{ start: '', end: '', whole: false, to: 'src/*' }])
})

test('Tailwind reads only the files of the copies that use the styles', async (t) => {
  const all = open(t, { files: FILES })
  const { store, names, dirOf, out } = all
  for (const name of names) await store.sync(name, dirOf(name))
  assert.match(readFileSync(join(out, 'v/c0/src/styles/all.css'), 'utf8'), /^@import 'tailwindcss' source\(none\);/)
  assert.deepEqual(sourcesIn(all, 'c0'), ['c0', 'c1', 'c2'])
  write(join(dirOf('c1'), 'src/styles/more.css'), 'a { color: red }\n')
  await store.sync('c1', dirOf('c1'), ['src/styles/more.css'])
  assert.deepEqual(sourcesIn(all, 'c0'), ['c0', 'c2'])
  assert.deepEqual(sourcesIn(all, 'c1'), ['c0', 'c1'])
  check(all)
  store.leave('c2')
  assert.deepEqual(sourcesIn(all, 'c0'), ['c0'])
  check(all)
})

test('a style can be written again, and the classes can be read again', async (t) => {
  const { out, names, store, dirOf } = open(t, { files: FILES })
  for (const name of names) await store.sync(name, dirOf(name))
  store.takeWrite('c0')
  assert.deepEqual(store.nearby('c1').own, ['c0/src/styles/all.css'])
  assert.deepEqual(store.nearby('c1').near.sort(), names)
  write(join(dirOf('c1'), 'src/styles/more.css'), '.more { color: red }\n')
  await store.sync('c1', dirOf('c1'), ['src/styles/more.css'])
  const { styles, touched, own, near } = store.takeWrite('c1')
  assert.deepEqual(styles, ['c1/src/styles/more.css'])
  assert.deepEqual(touched.sort(), ['c0/src/styles/all.css', 'c1/src/styles/all.css'])
  assert.deepEqual([own, near], [['c1/src/styles/all.css'], ['c1']])
  assert.deepEqual(store.takeWrite('c1'), { styles: [], touched: [], own, near })
  const read = (place) => readFileSync(join(out, 'v', place), 'utf8')
  const before = read(own[0])
  assert.deepEqual(store.styleAgain('c1', { styles, scans: own }), ['c1'])
  assert.equal(read(styles[0]), '.more { color: red }\n\n/* 1 */\n')
  assert.equal(read(own[0]), before)
  assert.equal(read('c1/one-dev-server.html'), '<!-- 1 -->\n')
  assert.ok(store.takeWrite('c1').touched.includes(own[0]))
  await store.sync('c1', dirOf('c1'), ['src/styles/more.css'])
  assert.equal(read(styles[0]), '.more { color: red }\n\n/* 1 */\n')
  write(join(dirOf('c1'), 'src/styles/more.css'), '.more { color: blue }\n')
  assert.deepEqual(store.styleAgain('c1', { styles: [...styles, 'gone/src/styles/more.css'], scans: ['gone/src/styles/all.css'] }), ['c1'])
  assert.equal(read(styles[0]), '.more { color: red }\n\n/* 1 */\n')
  store.leave('c1')
  assert.equal(existsSync(join(out, 'v/c1/one-dev-server.html')), false)
})

test('only the styles that read a folder are touched by an edit in it', async (t) => {
  const { names, store, dirOf } = open(t, { files: FILES })
  for (const name of names) await store.sync(name, dirOf(name))
  for (const name of names) {
    write(join(dirOf(name), 'src/styles/all.css'), `@import "tailwindcss";\n.own { content: "${name}" }\n`)
    await store.sync(name, dirOf(name), ['src/styles/all.css'])
  }
  const page = Object.keys(FILES).find((path) => /page\.[jt]sx?$/.test(path))
  write(join(dirOf('c1'), page), `${FILES[page]}\n`)
  await store.sync('c1', dirOf('c1'), [page])
  store.takeWrite('c1')
  write(join(dirOf('c1'), page), `${FILES[page]}\n\n`)
  await store.sync('c1', dirOf('c1'), [page])
  const { touched, own, near } = store.takeWrite('c1')
  assert.deepEqual(touched, own)
  assert.deepEqual(near, ['c1'])
})

test('the source of the import and a source of the project are kept', () => {
  const sources = ['../v/one', '../v/two']
  const within = (way) => sources.map((one) => `${one}/src/${way}`)
  const dress = (text) => withSources(text, { sources, within })
  assert.equal(dress("@import 'tailwindcss' prefix(tw);\n"), "@import 'tailwindcss' prefix(tw) source(none);\n\n@source \"../v/one\";\n@source \"../v/two\";\n")
  assert.equal(dress("@import 'tailwindcss' source('parts');\n"), "@import 'tailwindcss' source(none);\n\n@source \"../v/one/src/parts\";\n@source \"../v/two/src/parts\";\n")
  assert.equal(dress('@import "tailwindcss" source(none);\n@source "x";\n'), '@import "tailwindcss" source(none);\n@source "x";\n')
  assert.equal(dress('@tailwind utilities;\n'), '@tailwind utilities source(none);\n\n@source "../v/one";\n@source "../v/two";\n')
  assert.equal(isTailwindEntry('a.css', '@import "tailwindcss/theme" layer(theme);\n'), false)
  assert.equal(isTailwindEntry('a.css', '@import "tailwindcss/utilities.css" layer(utilities);\n'), true)
})
