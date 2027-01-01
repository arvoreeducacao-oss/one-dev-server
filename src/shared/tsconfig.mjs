import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

const withoutComments = (text) => text.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (one) => (one.startsWith('"') ? one : '')).replace(/,(\s*[}\]])/g, '$1')

const readOne = (path) => {
  const own = JSON.parse(withoutComments(readFileSync(path, 'utf8')))
  const options = own.compilerOptions ?? {}
  if (options.baseUrl) options.baseUrl = join(dirname(path), options.baseUrl)
  if (options.paths) options.pathsFrom = options.baseUrl ?? dirname(path)
  const from = typeof own.extends === 'string' && own.extends.startsWith('.') ? join(dirname(path), own.extends) : null
  const first = from && [from, `${from}.json`].find((one) => existsSync(one) && one.endsWith('.json'))
  const before = first ? readOne(first) : { compilerOptions: {} }
  return { ...own, compilerOptions: { ...before.compilerOptions, ...options } }
}

export const readTsconfig = (dir) => {
  const path = ['tsconfig.json', 'jsconfig.json'].map((one) => join(dir, one)).find(existsSync)
  if (!path) return { aliases: [], settings: null }
  const settings = readOne(path)
  const { paths = {}, pathsFrom, baseUrl, ...options } = settings.compilerOptions
  const aliases = Object.entries(paths)
    .map(([name, [to]]) => ({ name, to: relative(dir, join(pathsFrom, to)) }))
    .map(({ name, to }) => ({ start: name.split('*')[0], end: name.includes('*') ? name.split('*')[1] : '', whole: !name.includes('*'), to }))
    .sort((one, other) => other.start.length - one.start.length)
  if (baseUrl) aliases.push({ start: '', end: '', whole: false, to: join(relative(dir, baseUrl), '*') })
  delete settings.extends
  return { aliases, settings: { ...settings, compilerOptions: options }, name: path.split('/').at(-1) }
}
