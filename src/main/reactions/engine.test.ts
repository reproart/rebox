// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import {
  type IncomingEvent,
  MODEL_RUNS_PER_HOUR,
  makeReaction,
  type Reaction,
  type ReactionInput,
  type ReactionRun,
} from '../../shared/reactions'
import { type EngineDeps, type ModelRequest, ReactionEngine } from './engine'
import { runReactionScript } from './sandbox'

function setup(
  inputs: ReactionInput[],
  opts: {
    allowed?: string[]
    model?: (req: ModelRequest) => string | Error
    readyAt?: () => number
    refused?: string
  } = {}
) {
  const reactions: Reaction[] = inputs.map((i, n) => makeReaction(i, `r${n}`, 0)!)
  const runs: Record<string, ReactionRun[]> = {}
  const states: Record<string, Record<string, unknown>> = {}
  const published: { topic: string; payload: string; retain?: boolean }[] = []
  const slept: number[] = []
  const telegram: string[] = []
  const desktop: string[] = []
  const models: ModelRequest[] = []
  let now = 1_000
  const deps: EngineDeps = {
    reactions: () => reactions,
    publishAllowedTopics: () => opts.allowed ?? ['home/fan/#'],
    runScript: (code, input) => runReactionScript(code, input),
    loadState: (id) => states[id] ?? {},
    saveState: (id, s) => {
      states[id] = s
    },
    publish: async (p) => {
      published.push({ topic: p.topic, payload: p.payload, ...(p.retain ? { retain: true } : {}) })
    },
    notifyTelegram: async (text) => {
      telegram.push(text)
      return true
    },
    notifyDesktop: (title, body) => desktop.push(`${title}: ${body}`),
    runModel: async (req) => {
      models.push(req)
      const out = opts.model ? opts.model(req) : 'the model says hi'
      return out instanceof Error
        ? { ok: false, error: out.message, sessionId: 's1' }
        : { ok: true, answer: out, sessionId: 's1' }
    },
    saveRun: (id, run) => {
      runs[id] = [...(runs[id] ?? []), run]
    },
    now: () => now,
    readsReadyAt: () => (opts.readyAt ? opts.readyAt() : 0),
    readsRefused: () => opts.refused,
    sleep: async (ms) => {
      slept.push(ms)
      now += ms
    },
    log: vi.fn(),
  }
  const engine = new ReactionEngine(deps)
  const send = async (payload: string, topic = 'home/kitchen/temp', extra: Partial<IncomingEvent> = {}) => {
    engine.onEvent({ source: 'mqtt', topic, payload, retained: false, at: now, ...extra })
    await engine.idle()
    now += 1_000
  }
  const last = (id = 'r0') => runs[id]?.at(-1)
  const at = () => now
  return { engine, reactions, runs, states, published, telegram, desktop, models, send, last, slept, at }
}

describe('a reaction to an MQTT message', () => {
  it('pre filters, the model reads what pre gave as data, the answer goes to Telegram', async () => {
    const t = setup([
      {
        name: 'Hot kitchen',
        topic: 'home/+/temp',
        pre: 'event.json.t > 28 ? `temperature ${event.json.t}` : null',
        prompt: 'Say whether to switch the fan on.',
        delivery: { telegram: true },
      },
    ])
    await t.send('{"t": 20}')
    expect(t.models).toHaveLength(0)
    expect(t.last()).toMatchObject({ status: 'silent', topic: 'home/kitchen/temp' })
    await t.send('{"t": 31}')
    expect(t.models).toHaveLength(1)
    expect(t.models[0].message).toMatch(/^Say whether to switch the fan on\.[\s\S]*<event>\ntemperature 31\n<\/event>$/)
    expect(t.telegram).toEqual(['⚡ Hot kitchen\n\nthe model says hi'])
    expect(t.last()).toMatchObject({ status: 'delivered', sessionId: 's1', detail: 'the model says hi' })
  })

  it('without a model: send delivers at once, publish goes only to allowed topics', async () => {
    const t = setup([
      {
        name: 'Fan',
        topic: 'home/kitchen/temp',
        pre: 'return event.json.t > 28 ? { send: "fan on", publish: [{ topic: "home/fan/set", payload: "ON" }, { topic: "home/door/open", payload: 1 }] } : null',
        delivery: { notify: true },
      },
    ])
    await t.send('{"t": 30}')
    expect(t.published).toEqual([{ topic: 'home/fan/set', payload: 'ON' }])
    expect(t.desktop).toEqual(['Fan: fan on'])
    expect(t.last()?.status).toBe('delivered')
    expect(t.last()?.detail).toMatch(/published 1; Publishing to home\/door\/open is not allowed/)
  })

  it('never publishes to a topic a reaction listens to (a loop)', async () => {
    const t = setup([
      { name: 'Echo', topic: 'home/fan/state', pre: '({ publish: { topic: "home/fan/state", payload: "x" } })' },
    ])
    await t.send('1', 'home/fan/state')
    expect(t.published).toEqual([])
    expect(t.last()?.detail).toMatch(/loop/)
  })

  it('state is kept between events: report a threshold once, and again after it is crossed back', async () => {
    const t = setup([
      {
        name: 'Hysteresis',
        topic: 'home/kitchen/temp',
        pre: `const t = event.json.t
if (!state.hot && t > 28) { state.hot = true; return { send: 'hot ' + t } }
if (state.hot && t < 26) { state.hot = false; return { send: 'ok ' + t } }
return null`,
        delivery: { telegram: true },
      },
    ])
    for (const v of [27, 29, 30, 27, 25, 29]) await t.send(`{"t": ${v}}`)
    expect(t.telegram.map((x) => x.split('\n\n')[1])).toEqual(['hot 29', 'ok 25', 'hot 29'])
    expect(t.states.r0).toEqual({ hot: true })
  })

  it('post decides what goes out, or nothing', async () => {
    const t = setup(
      [
        {
          name: 'Urgent only',
          topic: 'servers/#',
          prompt: 'Is it urgent? Answer URGENT or NO, then why.',
          post: 'answer.startsWith("URGENT") ? answer.slice(7) : null',
          delivery: { telegram: true },
        },
      ],
      { model: (req) => (req.message.includes('disk') ? 'URGENT disk full' : 'NO backup done') }
    )
    await t.send('backup done', 'servers/a')
    await t.send('disk full', 'servers/b')
    expect(t.telegram).toEqual(['⚡ Urgent only\n\ndisk full'])
    expect(t.runs.r0.map((r) => r.status)).toEqual(['silent', 'delivered'])
  })

  it('a failure is recorded each time and said once', async () => {
    const t = setup([{ name: 'Broken', topic: 'home/#', pre: 'event.json.nope.deeper' }])
    await t.send('{}')
    await t.send('{}')
    expect(t.runs.r0.map((r) => r.status)).toEqual(['error', 'error'])
    expect(t.runs.r0[0].detail).toMatch(/^pre script: TypeError/)
    expect(t.desktop).toHaveLength(1)
  })

  it('the model error is a failure; the chat it answered in is kept', async () => {
    const t = setup([{ name: 'M', topic: 'home/#', prompt: 'p' }], { model: () => new Error('timeout') })
    await t.send('x', 'home/x')
    expect(t.last()).toMatchObject({ status: 'error', detail: 'model: timeout', sessionId: 's1' })
  })

  it('the gate: retained and unchanged are skipped quietly, a pause is shown, the model runs at most N an hour', async () => {
    const t = setup([{ name: 'G', topic: 'home/#', prompt: 'p', onlyChanges: true, cooldown: 0 }])
    await t.send('a', 'home/x', { retained: true })
    await t.send('a', 'home/x')
    expect(t.runs.r0).toBeUndefined()
    for (let i = 0; i < MODEL_RUNS_PER_HOUR + 1; i++) await t.send(`v${i}`, 'home/x')
    expect(t.models).toHaveLength(MODEL_RUNS_PER_HOUR)
    expect(t.last()).toMatchObject({ status: 'skipped', detail: 'hourly limit of model runs' })
  })

  it('a paused reaction gets nothing; another topic is not its business', async () => {
    const t = setup([{ name: 'P', topic: 'home/kitchen/temp', pre: 'true', delivery: { notify: true } }])
    t.reactions[0].enabled = false
    await t.send('1')
    t.reactions[0].enabled = true
    await t.send('1', 'home/other')
    expect(t.runs.r0).toBeUndefined()
  })
})

describe('a reaction that reads other topics', () => {
  const boiler: ReactionInput = {
    name: 'Boiler',
    topic: 'home/boiler/check',
    reads: ['home/boiler/temp', 'home/mode'],
    pre: `
      const mode = topics['home/mode'], temp = topics['home/boiler/temp'];
      if (!mode || !temp) return { send: 'no data' };
      if (mode.payload !== 'auto') return null;
      return temp.json.t > 30 ? { publish: { topic: 'home/boiler/pump', payload: 'ON', retain: true } } : null;
    `,
    delivery: { notify: true },
  }

  it('decides on the retained values of other topics, in the script alone; they never start it', async () => {
    const t = setup([boiler], { allowed: ['home/boiler/pump'] })
    await t.send('auto', 'home/mode', { retained: true })
    await t.send('{"t": 33.4}', 'home/boiler/temp', { retained: true })
    await t.send('{"t": 33.5}', 'home/boiler/temp')
    expect(t.runs).toEqual({})
    await t.send('now', 'home/boiler/check')
    expect(t.published).toEqual([{ topic: 'home/boiler/pump', payload: 'ON', retain: true }])
    expect(t.models).toEqual([])
    await t.send('manual', 'home/mode')
    await t.send('now', 'home/boiler/check')
    expect(t.published).toHaveLength(1)
    expect(t.last()?.status).toBe('silent')
  })

  it('the values are those of the moment the event came, not when its turn came', async () => {
    const t = setup([boiler], { allowed: ['home/boiler/pump'] })
    await t.send('auto', 'home/mode', { retained: true })
    await t.send('{"t": 33}', 'home/boiler/temp', { retained: true })
    t.engine.onEvent({ source: 'mqtt', topic: 'home/boiler/check', payload: 'x', retained: false, at: t.at() })
    t.engine.onEvent({ source: 'mqtt', topic: 'home/boiler/temp', payload: '{"t": 20}', retained: false, at: t.at() })
    await t.engine.idle()
    expect(t.published).toHaveLength(1)
  })

  it('an empty message removes a value, as the broker does; a missing value is missing', async () => {
    const t = setup([boiler], { allowed: ['home/boiler/pump'] })
    await t.send('auto', 'home/mode', { retained: true })
    await t.send('{"t": 33}', 'home/boiler/temp', { retained: true })
    await t.send('', 'home/boiler/temp', { retained: true })
    await t.send('now', 'home/boiler/check')
    expect(t.desktop).toEqual(['Boiler: no data'])
    expect(t.published).toEqual([])
  })

  it('an event right after subscribing waits for the retained values, then reads them', async () => {
    let ready = 0
    const t = setup([boiler], { allowed: ['home/boiler/pump'], readyAt: () => ready })
    ready = t.at() + 1_500
    t.engine.onEvent({ source: 'mqtt', topic: 'home/boiler/check', payload: 'x', retained: false, at: t.at() })
    // still on their way while the event waits
    t.engine.onEvent({ source: 'mqtt', topic: 'home/mode', payload: 'auto', retained: true, at: t.at() })
    t.engine.onEvent({ source: 'mqtt', topic: 'home/boiler/temp', payload: '{"t":31}', retained: true, at: t.at() })
    await t.engine.idle()
    expect(t.slept).toEqual([1_500])
    expect(t.published).toHaveLength(1)
  })

  it('decides nothing while the broker has not confirmed the subscription, or refused it', async () => {
    const silent = setup([boiler], { allowed: ['home/boiler/pump'], readyAt: () => Number.POSITIVE_INFINITY })
    await silent.send('now', 'home/boiler/check')
    expect(silent.last()).toMatchObject({ status: 'error', detail: expect.stringMatching(/not confirmed/) })
    // the script would have said "no data", as if there were none
    expect(silent.desktop).toEqual([expect.stringMatching(/failed.*not confirmed/)])
    expect(silent.slept.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(3_000)
    const no = setup([boiler], { refused: 'the broker refused the subscription to home/mode' })
    await no.send('now', 'home/boiler/check')
    expect(no.last()).toMatchObject({
      status: 'error',
      detail: 'reads: the broker refused the subscription to home/mode',
    })
  })

  it('waits on when the confirmation comes during the wait', async () => {
    let ready = Number.POSITIVE_INFINITY
    const t = setup([boiler], { allowed: ['home/boiler/pump'], readyAt: () => ready })
    t.engine.onEvent({ source: 'mqtt', topic: 'home/boiler/check', payload: 'x', retained: false, at: t.at() })
    ready = t.at() + 700
    t.engine.onEvent({ source: 'mqtt', topic: 'home/mode', payload: 'auto', retained: true, at: t.at() })
    t.engine.onEvent({ source: 'mqtt', topic: 'home/boiler/temp', payload: '{"t":31}', retained: true, at: t.at() })
    await t.engine.idle()
    expect(t.published).toHaveLength(1)
  })

  it('a filter that holds too many topics fails the run instead of deciding on a part', async () => {
    const t = setup([{ ...boiler, reads: ['home/#'] }], { allowed: ['home/boiler/pump'] })
    for (let i = 0; i < 101; i++)
      t.engine.onEvent({ source: 'mqtt', topic: `home/s${i}`, payload: '1', retained: true, at: 0 })
    await t.send('now', 'home/boiler/check')
    expect(t.last()).toMatchObject({ status: 'error', detail: expect.stringMatching(/reads: .*more than 100/) })
  })

  it('a test uses the kept values with the sample over them, and says what would be refused', async () => {
    const t = setup([], { allowed: ['home/boiler/pump'] })
    // a test does not keep values: a reaction does
    const steps = await t.engine.test(
      { ...boiler, topic: 'home/#' },
      { topic: 'home/boiler/check', payload: 'x', topics: { 'home/mode': 'auto', 'home/boiler/temp': '{"t": 40}' } }
    )
    expect(steps[0]).toMatchObject({
      step: 'pre',
      ok: true,
      publish: [{ topic: 'home/boiler/pump', payload: 'ON', retain: true }],
      refused: [expect.stringMatching(/starts a reaction itself \(home\/#\)/)],
      topics: { 'home/boiler/temp': '{"t": 40}', 'home/mode': 'auto' },
    })
    const fine = await t.engine.test(boiler, {
      topic: 'home/boiler/check',
      payload: 'x',
      topics: { 'home/mode': 'auto', 'home/boiler/temp': '{"t": 40}' },
    })
    expect(fine[0].refused).toBeUndefined()
  })
})

describe('a test run', () => {
  it('runs the scripts on a sample, without delivering or keeping the state', async () => {
    const t = setup([])
    const steps = await t.engine.test(
      {
        topic: 'home/#',
        pre: 'state.n = 1; `t=${event.json.t}`',
        prompt: 'p',
        post: '({ send: answer + "!", publish: { topic: "home/fan/set", payload: "ON" } })',
      },
      { topic: 'home/x', payload: '{"t": 5}', answer: 'model text' }
    )
    expect(steps.map((s) => s.step)).toEqual(['pre', 'model', 'post', 'deliver'])
    expect(steps[0]).toMatchObject({ ok: true, result: 't=5', state: { n: 1 } })
    expect(steps[3]).toMatchObject({ result: 'model text!' })
    expect(steps[2].publish).toEqual([{ topic: 'home/fan/set', payload: 'ON' }])
    expect(t.published).toEqual([])
    expect(t.states).toEqual({})
  })

  it('runs a series with the state going from one message to the next, as a hysteresis needs', async () => {
    const t = setup([])
    const heater = {
      topic: 'home/temp',
      pre: `
        const v = Number(event.payload)
        if (v < 20) state.on = true
        if (v > 22) state.on = false
        state.on ? 'ON' : 'OFF'
      `,
    }
    const steps = await t.engine.test(heater, {
      topic: 'home/temp',
      payload: '21',
      state: { on: true },
      then: [{ payload: '23' }, { payload: '21' }, { payload: '19' }],
    })
    expect(steps.filter((s) => s.step === 'pre').map((s) => [s.message, s.result])).toEqual([
      [1, 'ON'],
      [2, 'OFF'],
      [3, 'OFF'],
      [4, 'ON'],
    ])
    expect(t.states).toEqual({})
  })

  it('tells real values from given ones, and lets a given one be old', async () => {
    const t = setup([])
    const steps = await t.engine.test(
      {
        topic: 'home/check',
        reads: ['home/+'],
        pre: `const m = topics['home/mode']; [m.payload, m.retained, Date.parse(event.time) - Date.parse(m.time)].join()`,
      },
      {
        topic: 'home/check',
        payload: 'x',
        live: new Map([['home/temp', { payload: '20', at: 0, retained: true }]]),
        topics: { 'home/mode': { payload: 'auto', retained: true, age_seconds: 60 } },
        note: 'a note',
      }
    )
    expect(steps[0]).toMatchObject({ result: 'auto,true,60000', given: ['home/check', 'home/mode'], note: 'a note' })
    expect(steps[0].topics).toMatchObject({ 'home/temp': '20', 'home/mode': 'auto' })
  })

  it('shows where a script breaks', async () => {
    const t = setup([])
    const steps = await t.engine.test({ topic: 'a', pre: 'syntax error here' }, { topic: 'a', payload: 'x' })
    expect(steps).toEqual([{ step: 'pre', ok: false, error: expect.stringMatching(/SyntaxError/), log: '' }])
  })
})
