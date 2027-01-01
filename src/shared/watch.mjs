import { existsSync, lstatSync, readdirSync, watch } from 'node:fs'
import { join, relative } from 'node:path'
import { SKIPPED } from './project.mjs'

const isSkipped = (path) => path.split('/').some((part) => SKIPPED.test(part))

const wholeTree = (dir, tell) => {
  const watcher = watch(dir, { recursive: true }, (_, path) => {
    if (path === null) tell(null)
    else if (!isSkipped(path)) tell(path)
  })
  watcher.on('error', () => tell(null))
  return () => watcher.close()
}

const folderByFolder = (dir, tell) => {
  const watchers = new Map()
  const close = (at) => { watchers.get(at)?.close(); watchers.delete(at) }
  const open = (at, isNew) => {
    if (watchers.has(at)) return
    try {
      const watcher = watch(at, (_, name) => {
        if (name === null) return tell(null)
        if (SKIPPED.test(name)) return
        const path = join(at, name)
        const found = existsSync(path) ? lstatSync(path) : null
        if (found?.isDirectory()) return open(path, true)
        if (!found && watchers.has(path)) { close(path); return tell(null) }
        tell(relative(dir, path))
      })
      watcher.on('error', () => close(at))
      watchers.set(at, watcher)
      for (const one of readdirSync(at, { withFileTypes: true })) {
        if (SKIPPED.test(one.name)) continue
        if (one.isDirectory()) open(join(at, one.name), isNew)
        else if (isNew) tell(relative(dir, join(at, one.name)))
      }
    } catch {
      close(at)
    }
  }
  open(dir, false)
  return () => { for (const at of [...watchers.keys()]) close(at) }
}

export const watchFolder = (dir, tell) => (process.platform === 'linux' ? folderByFolder : wholeTree)(dir, tell)
