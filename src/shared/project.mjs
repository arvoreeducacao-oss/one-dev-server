import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { promisify } from 'node:util'
import { HAS_IMPORTS, importsOf, targetsOf } from './imports.mjs'

const run = promisify(execFile)
const LINK = '120000'

export const SKIPPED = /^(node_modules|\..*)$/

const folders = (root, at = root, found = { names: new Set(), dirs: [] }) => {
  found.dirs.push(at)
  for (const one of readdirSync(at, { withFileTypes: true })) {
    const path = join(at, one.name)
    if (one.isDirectory()) { if (!SKIPPED.test(one.name)) folders(root, path, found) }
    else found.names.add(relative(root, path))
  }
  return found
}

export const sumOf = (body) => createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex')

const git = async (dir, ...args) => (await run('git', ['-C', dir, ...args], { maxBuffer: 1 << 28, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } })).stdout.split('\0').filter(Boolean)

const cleanSums = async (dir) => {
  try {
    const [known, changed] = await Promise.all([git(dir, 'ls-files', '-s', '-z', '--', '.'), git(dir, 'diff-files', '--name-only', '--relative', '-z', '--', '.')])
    const sums = new Map()
    for (const line of known) {
      const [mode, sum, stage] = line.split('\t')[0].split(' ')
      if (mode !== LINK && stage === '0') sums.set(line.slice(line.indexOf('\t') + 1), sum)
    }
    for (const path of changed) sums.delete(path)
    return sums
  } catch {
    return new Map()
  }
}

export const createReader = () => {
  const cache = new Map()

  const importsIn = (path, sum, aliases, body) => {
    if (!HAS_IMPORTS.test(path)) return []
    const key = `${path}\0${sum}`
    if (!cache.has(key)) cache.set(key, importsOf(body().toString('utf8'), path, aliases))
    return cache.get(key)
  }

  const read = async ({ dir, aliases, rootsOf, stamps = new Map() }) => {
    const { names, dirs } = folders(dir)
    const clean = await cleanSums(dir)
    const files = new Map()
    const roots = rootsOf(names)
    const line = [...roots]
    const seen = new Set(line)
    const missing = []
    for (const path of line) {
      let body
      const load = () => (body ??= readFileSync(join(dir, path)))
      let sum = clean.get(path)
      if (!sum) {
        const { mtimeMs, size } = lstatSync(join(dir, path))
        const stamp = stamps.get(path)
        if (stamp && stamp.mtimeMs === mtimeMs && stamp.size === size) sum = stamp.sum
        else { sum = sumOf(load()); stamps.set(path, { mtimeMs, size, sum }) }
      }
      const imports = importsIn(path, sum, aliases, load)
      const targets = imports.map((one) => targetsOf(one, names))
      const to = [...new Set(targets.flat())]
      files.set(path, { path, sum, imports, targets, to })
      for (const [at, one] of imports.entries()) {
        if (!targets[at].length && one.known && one.kind === 'code') missing.push({ path, spec: one.spec, aim: one.aim })
      }
      for (const next of to) if (!seen.has(next)) { seen.add(next); line.push(next) }
    }
    for (const file of files.values()) {
      for (const [at, one] of file.imports.entries()) {
        if (one.kind !== 'template') continue
        for (const target of file.targets[at]) if (!files.get(target).to.includes(file.path)) files.get(target).to = [...files.get(target).to, file.path]
      }
    }
    return { files, names, dirs, roots: new Set(roots), missing, stamps }
  }

  return { read, importsIn }
}

const groupsOf = (paths, edges) => {
  const index = new Map()
  const low = new Map()
  const held = new Set()
  const stack = []
  const groups = []
  for (const root of paths) {
    if (index.has(root)) continue
    const calls = [{ node: root, next: edges(root), at: 0 }]
    index.set(root, index.size); low.set(root, index.get(root)); stack.push(root); held.add(root)
    while (calls.length) {
      const call = calls.at(-1)
      if (call.at < call.next.length) {
        const to = call.next[call.at++]
        if (!index.has(to)) {
          index.set(to, index.size); low.set(to, index.get(to)); stack.push(to); held.add(to)
          calls.push({ node: to, next: edges(to), at: 0 })
        } else if (held.has(to)) low.set(call.node, Math.min(low.get(call.node), index.get(to)))
        continue
      }
      calls.pop()
      if (calls.length) low.set(calls.at(-1).node, Math.min(low.get(calls.at(-1).node), low.get(call.node)))
      if (low.get(call.node) !== index.get(call.node)) continue
      const group = []
      let last
      do { last = stack.pop(); held.delete(last); group.push(last) } while (last !== call.node)
      groups.push(group)
    }
  }
  return groups
}

const treeOf = (own, below) => createHash('sha1').update(own.join('\n')).update('\n--\n').update(below.join('\n')).digest('base64url')

export const nameTrees = (files, only = files) => {
  const edges = only === files ? (path) => files.get(path).to : (path) => files.get(path).to.filter((to) => only.has(to))
  for (const group of groupsOf([...only.keys()], edges)) {
    if (group.length === 1) {
      const file = files.get(group[0])
      file.tree = treeOf([`${file.path}=${file.sum}`], file.to.filter((to) => to !== file.path).map((to) => `${to}=${files.get(to).tree}`).sort())
      continue
    }
    const inside = new Set(group)
    const below = new Set()
    for (const path of group) for (const to of files.get(path).to) if (!inside.has(to)) below.add(to)
    const tree = treeOf(group.sort().map((path) => `${path}=${files.get(path).sum}`), [...below].sort().map((path) => `${path}=${files.get(path).tree}`))
    for (const path of group) files.get(path).tree = tree
  }
}
