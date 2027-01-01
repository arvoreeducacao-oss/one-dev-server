#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { about, call, ensureGate, isClosed, stopGate } from './client.mjs'
import { VERSION } from './gate.mjs'
import { lastLines } from './project.mjs'
import { places } from './places.mjs'

const HELP = `one-dev-server ${VERSION}

  one-dev-server up [--name <copy>]   give this folder an address and print it
  one-dev-server ls                   show every copy, awake or asleep
  one-dev-server logs [<copy>]        print what the copy's server said
  one-dev-server sleep [<copy>]       put a copy to sleep now, and only this one
  one-dev-server rm [<copy>]          forget a copy
  one-dev-server stop                 close every copy and the gate

A copy wakes when its address is opened and sleeps when nobody looks.
Without <copy>, the command uses the copy of the current folder.
Add --json to read the answer from a script.`

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { name: { type: 'string' }, json: { type: 'boolean' }, lines: { type: 'string', default: '80' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } }
})
const [command = 'up', id] = positionals
const which = { id, from: process.cwd() }
const say = (value, text) => console.log(values.json ? JSON.stringify(value, null, 2) : text)

const megabytes = (bytes) => (bytes ? `${Math.round(bytes / 1024 ** 2)} MB` : '')

const table = (rows) => {
  const wide = rows[0].map((_, at) => Math.max(...rows.map((row) => row[at].length)))
  return rows.map((row) => row.map((cell, at) => cell.padEnd(wide[at])).join('  ').trimEnd()).join('\n')
}

const rowsOf = (all) => {
  const isShared = all.some((one) => one.shared)
  const firsts = new Map()
  const rows = all.map((one) => {
    const state = one.trouble ? `${one.state} (${one.trouble})` : one.state || 'asleep'
    const first = one.shared && one.state === 'awake' ? firsts.get(one.server) ?? firsts.set(one.server, one.id).get(one.server) : one.id
    const memory = first === one.id ? megabytes(one.memory) : `in ${first}`
    return [one.id, state, one.shared && one.state !== 'awake' ? '' : memory, one.url || '']
  })
  const notes = all.filter((one) => one.note).map((one) => `${one.id} has its own server: ${one.note}`)
  return [table([['COPY', 'STATE', isShared ? 'SERVER' : 'MEMORY', 'ADDRESS'], ...rows]), ...notes].join('\n')
}

const commands = {
  up: async () => {
    await ensureGate()
    const copy = await call('up', { from: process.cwd(), name: values.name, node: process.execPath })
    say(copy, copy.url)
  },
  ls: async () => {
    const all = await about() ? await call('list') : JSON.parse(readFileSync(places().copies, 'utf8'))
    if (!all.length) return say([], 'No copies yet. Run "one-dev-server up" in a project folder.')
    say(all, rowsOf(all))
  },
  logs: async () => {
    const { path } = await call('log', which)
    console.log(lastLines(path, Number(values.lines) || 80))
  },
  sleep: async () => { const copy = await call('sleep', which); say(copy, `${copy.id} is asleep`) },
  rm: async () => { const copy = await call('remove', which); say(copy, `${copy.id} was forgotten`) },
  stop: async () => {
    const open = await about()
    if (open) await stopGate(open.pid)
    say({}, 'The gate is closed')
  }
}

if (values.version) console.log(VERSION)
else if (values.help || !Object.hasOwn(commands, command)) {
  console.log(HELP)
  process.exitCode = values.help ? 0 : 1
} else {
  try {
    await commands[command]()
  } catch (error) {
    console.error(isClosed(error) ? 'No copy is running yet. Run "one-dev-server up" in a project folder.' : error.message)
    process.exitCode = 1
  }
}
