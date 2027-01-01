import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { test } from 'node:test'
import { promisify } from 'node:util'

const run = promisify(execFile)
const REST = JSON.stringify(new URL('../src/shared/rest.mjs', import.meta.url).href)

test('a process that worked and stopped gives the memory back', async () => {
  const code = `
    import { cleanWhenIdle } from ${REST}
    cleanWhenIdle({ every: 200 })
    let all = Array.from({ length: 3_000_000 }, (_, at) => ({ at }))
    for (const end = Date.now() + 500; Date.now() < end;) all[0].at += 1
    const full = process.memoryUsage().heapUsed
    all = null
    await new Promise((done) => setTimeout(done, 2000))
    console.log(JSON.stringify([full, process.memoryUsage().heapUsed]))
  `
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', code])
  const [full, rested] = JSON.parse(stdout)
  assert.ok(rested < full / 4, `${full} became ${rested}`)
})
