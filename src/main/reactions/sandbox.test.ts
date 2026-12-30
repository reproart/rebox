// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { runReactionScript, scriptEvent } from './sandbox'

const event = scriptEvent({ topic: 'home/kitchen/temp', payload: '{"t": 30}', at: 0 })

describe('reaction scripts in the sandbox', () => {
  it('see the event, give back the last expression and the state', async () => {
    const out = await runReactionScript(
      'state.n = (state.n || 0) + 1; event.json.t > 28 ? `hot: ${event.json.t}` : null',
      {
        event,
        state: { n: 1 },
      }
    )
    expect(out).toEqual({ ok: true, value: 'hot: 30', state: { n: 2 }, log: '' })
  })

  it('take `return` at the top level, and console.log', async () => {
    const out = await runReactionScript('console.log("seen", event.topic); return { send: answer.toUpperCase() }', {
      event,
      state: {},
      answer: 'ok',
    })
    expect(out).toMatchObject({ ok: true, value: { send: 'OK' }, log: 'seen home/kitchen/temp' })
  })

  it('have no files, network or processes', async () => {
    for (const code of ['require("fs")', 'fetch("http://x")', 'process.exit(1)', 'readFile("/etc/passwd")']) {
      const out = await runReactionScript(code, { event, state: {} })
      expect(out.ok).toBe(false)
    }
  })

  it('are stopped when they loop, and refuse a state too large', async () => {
    const loop = await runReactionScript('while (true) {}', { event, state: {} }, 200)
    expect(loop).toMatchObject({ ok: false, error: expect.stringMatching(/longer than/) })
    const big = await runReactionScript('state.x = "a".repeat(20000); 1', { event, state: {} })
    expect(big).toMatchObject({ ok: false, error: expect.stringMatching(/state is larger/) })
  })

  it('see the topics read as topics, and an empty object when there are none', async () => {
    const topics = { 'home/mode': { payload: 'auto', json: null, time: '2026-01-01T00:00:00.000Z', retained: true } }
    const out = await runReactionScript("topics['home/mode'].payload + (topics['x'] === undefined)", {
      event,
      topics,
      state: {},
    })
    expect(out).toMatchObject({ ok: true, value: 'autotrue' })
    expect(await runReactionScript('typeof topics', { event, state: {} })).toMatchObject({ value: 'object' })
  })

  it('a payload that is not JSON: json is null', () => {
    expect(scriptEvent({ topic: 't', payload: 'ON', at: 0 }).json).toBeNull()
  })
})
