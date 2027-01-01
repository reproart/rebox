// @vitest-environment node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runScript } from '../mcp/script-runner'
import { runReactionScript, scriptEvent } from '../reactions/sandbox'
import { officeText } from './office'
import { WorkerPool } from './pool'

/** The longest time the main thread did not come to its turn while something ran */
async function longestPause(work: () => Promise<unknown>): Promise<number> {
  let last = performance.now()
  let longest = 0
  const beat = setInterval(() => {
    const now = performance.now()
    longest = Math.max(longest, now - last)
    last = now
  }, 5)
  await work().catch(() => undefined)
  clearInterval(beat)
  return longest
}

// the thread's side written out, to see what a broken one does
const THREAD = `
const { parentPort, receiveMessageOnPort } = require('node:worker_threads')
let jobs = 0
parentPort.on('message', async ({ data, port, flag }) => {
  jobs++
  if (data === 'die') process.exit(3)
  if (data === 'throw') setTimeout(() => { throw new Error('broken') }, 0)
  else if (data === 'loop') for (;;);
  else if (data === 'ask') {
    const cell = new Int32Array(flag)
    for (const n of [1, 2]) {
      Atomics.store(cell, 0, 0)
      port.postMessage(['double', [n]])
      Atomics.wait(cell, 0, 0)
      last = receiveMessageOnPort(port).message
    }
    parentPort.postMessage({ ok: true, result: last })
  } else { await new Promise((r) => setTimeout(r, data)); parentPort.postMessage({ ok: true, result: jobs }) }
})`

describe('the pool of threads', () => {
  it('keeps a thread for the next job, and runs no more at once than it may', async () => {
    const pool = new WorkerPool(THREAD, { max: 2 })
    expect(await pool.run(1, { timeoutMs: 5000 })).toBe(1)
    expect(await pool.run(1, { timeoutMs: 5000 })).toBe(2)
    const jobs = await Promise.all([1, 2, 3, 4].map(() => pool.run<number>(20, { timeoutMs: 5000 })))
    // the third and the fourth waited for a thread
    expect(Math.max(...jobs)).toBeGreaterThan(2)
  })
  it('goes on after a job that loops, throws or ends its thread', async () => {
    const pool = new WorkerPool(THREAD, { max: 1 })
    await expect(pool.run('loop', { timeoutMs: 200 })).rejects.toThrow(/too long/)
    await expect(pool.run('throw', { timeoutMs: 5000 })).rejects.toThrow(/broken/)
    await expect(pool.run('die', { timeoutMs: 5000 })).rejects.toThrow(/ended/)
    expect(await pool.run(1, { timeoutMs: 5000 })).toBe(1)
  })
  it('answers the calls of a job, and passes errors on', async () => {
    const pool = new WorkerPool(THREAD, { max: 1 })
    const asked: unknown[] = []
    const onCall = (name: string, [n]: unknown[]) => {
      asked.push([name, n])
      if (n === 2) throw new Error('no more')
      return Number(n) * 2
    }
    expect(await pool.run('ask', { timeoutMs: 5000, onCall })).toEqual({ error: 'no more' })
    expect(asked).toEqual([
      ['double', 1],
      ['double', 2],
    ])
  })
  it('ends a thread that nobody needs', async () => {
    const pool = new WorkerPool(THREAD, { max: 1, idleMs: 30 })
    await pool.run(1, { timeoutMs: 5000 })
    await new Promise((r) => setTimeout(r, 200))
    expect(await pool.run(1, { timeoutMs: 5000 })).toBe(1)
  })
})

describe('a long computation', () => {
  const noFiles = {
    resolveSync(): string {
      throw new Error('no files')
    },
  }
  it('of a script that loops leaves the main thread free, and other scripts run beside it', async () => {
    let other = ''
    const pause = await longestPause(async () => {
      const loop = runScript('while (true) {}', { paths: noFiles, allowWrite: false, timeoutMs: 700 })
      other = await runScript('6 * 7', { paths: noFiles, allowWrite: false })
      await loop
    })
    expect(other).toBe('Result:\n42')
    // in the main thread it would be the whole 700 ms
    expect(pause).toBeLessThan(600)
  })
  it('of a reaction that gives back something odd is still an answer', async () => {
    const event = scriptEvent({ topic: 'a', payload: '1', at: 0 })
    expect(await runReactionScript('Symbol("x")', { event, state: {} })).toHaveProperty('ok')
    expect(await runReactionScript('1 + 1', { event, state: {} })).toMatchObject({ ok: true, value: 2 })
  })
})

describe('Office files', () => {
  let dir = ''
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-'))
  })
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
  it('are read in a thread, and a broken one is an error', async () => {
    const { zipSync, strToU8 } = await import('fflate')
    const cells = Array.from({ length: 300 }, (_, i) => `<row><c t="inlineStr"><is><t>ячейка ${i}</t></is></c></row>`)
    const file = path.join(dir, 'a.xlsx')
    fs.writeFileSync(
      file,
      zipSync({
        '[Content_Types].xml': strToU8('<Types/>'),
        'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${cells.join('')}</sheetData></worksheet>`),
      })
    )
    expect(await officeText(file)).toContain('ячейка 299')
    const bad = path.join(dir, 'bad.docx')
    fs.writeFileSync(bad, 'not a zip')
    await expect(officeText(bad)).rejects.toThrow()
  })
})
