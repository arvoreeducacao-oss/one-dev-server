import { constants, copyFileSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

const folderOf = (name) => `~${name}`
const look = (path) => { const found = statSync(path, { throwIfNoEntry: false }); return found?.isFile() ? found : null }

const isSame = (one, other) => {
  const [first, second] = [look(one), look(other)]
  if (!first || !second || first.size !== second.size) return false
  return first.ino === second.ino || readFileSync(one).equals(readFileSync(other))
}

export const copyFile = (from, to) => {
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to, constants.COPYFILE_FICLONE)
}

export const ownWay = ({ out, name, dir, path }) => {
  let file
  try { file = decodeURIComponent(path) } catch { return path }
  if (file.length < 2 || file.split('/').includes('..')) return path
  const own = join(dir, 'public', file)
  if (!look(own) || isSame(own, join(out, 'public', file))) return path
  const at = join(out, 'public', folderOf(name), file)
  if (!isSame(own, at)) copyFile(own, at)
  return `/${folderOf(name)}${path}`
}

export const dropOwn = (out, name) => rmSync(join(out, 'public', folderOf(name)), { recursive: true, force: true })
