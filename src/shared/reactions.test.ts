import { describe, expect, it } from 'vitest'
import {
  addRun,
  brokerUrlError,
  checkTopicFilter,
  cleanMqttSettings,
  cleanReactions,
  Gate,
  type IncomingEvent,
  makeReaction,
  MODEL_RUNS_PER_HOUR,
  modelMessage,
  publishAllowed,
  publishLevel,
  reactionInputError,
  type ReactionRun,
  readDecision,
  readsSnapshot,
  RUNS_MAX,
  shownRun,
  topicMatches,
  type TopicValue,
} from './reactions'

const event = (payload: string, extra: Partial<IncomingEvent> = {}): IncomingEvent => ({
  source: 'mqtt',
  topic: 'home/kitchen/temp',
  payload,
  retained: false,
  at: 0,
  ...extra,
})

describe('topics', () => {
  it('checks filters as MQTT does', () => {
    expect(checkTopicFilter('home/+/temp')).toEqual({ ok: true, topic: 'home/+/temp' })
    expect(checkTopicFilter('home/#').ok).toBe(true)
    expect(checkTopicFilter('home/#/x').ok).toBe(false)
    expect(checkTopicFilter('home/ab+').ok).toBe(false)
    expect(checkTopicFilter('  ').ok).toBe(false)
  })

  it('matches wildcards, not $SYS by a leading one', () => {
    expect(topicMatches('home/+/temp', 'home/kitchen/temp')).toBe(true)
    expect(topicMatches('home/+/temp', 'home/kitchen/hum')).toBe(false)
    expect(topicMatches('home/#', 'home/a/b/c')).toBe(true)
    expect(topicMatches('home/#', 'home')).toBe(true)
    expect(topicMatches('#', '$SYS/broker/uptime')).toBe(false)
    expect(topicMatches('home/temp', 'home/temp/x')).toBe(false)
  })

  it('publishes only to allowed topics, never to one a reaction listens to', () => {
    const reactions = [{ topic: 'home/+/temp', enabled: true }]
    expect(publishAllowed('home/fan/set', ['home/fan/#'], reactions)).toEqual({ ok: true })
    expect(publishAllowed('home/fan/set', [], reactions).ok).toBe(false)
    const loop = publishAllowed('home/fan/temp', ['home/#'], reactions)
    expect(loop.ok === false && loop.error).toMatch(/loop/)
    expect(publishAllowed('home/+/set', ['home/#'], reactions).ok).toBe(false)
  })
})

describe('reactions as stored', () => {
  const input = { name: 'Hot kitchen', topic: 'home/kitchen/temp', pre: 'event.json.t > 28' }

  it('needs a name, a topic and at least one step', () => {
    expect(reactionInputError(input)).toBeNull()
    expect(reactionInputError({ ...input, name: ' ' })).toMatch(/name/)
    expect(reactionInputError({ name: 'x', topic: 'a/#/b', prompt: 'p' })).toMatch(/#/)
    expect(reactionInputError({ name: 'x', topic: 'a' })).toMatch(/pre script/)
  })

  it('reads: valid filters, each once, at most 10, kept through storage', () => {
    const made = makeReaction({ ...input, reads: ['home/mode', ' ', 'home/mode', 'home/+/set'] }, 'a', 0)
    expect(made?.reads).toEqual(['home/mode', 'home/+/set'])
    expect(makeReaction(input, 'b', 0)).not.toHaveProperty('reads')
    expect(reactionInputError({ ...input, reads: ['a/#/b'] })).toMatch(/^reads: /)
    expect(reactionInputError({ ...input, reads: Array.from({ length: 11 }, (_, i) => `t${i}`) })).toMatch(/at most 10/)
    expect(cleanReactions([made])[0].reads).toEqual(['home/mode', 'home/+/set'])
  })

  it('the snapshot of the topics read: the matching ones, in order', () => {
    const v = (payload: string): TopicValue => ({ payload, at: 0, retained: true })
    const values = new Map([
      ['home/z', v('1')],
      ['home/a', v('2')],
      ['office/a', v('3')],
    ])
    const snap = readsSnapshot(values, ['home/+'])
    expect(snap.ok && Object.keys(snap.topics)).toEqual(['home/a', 'home/z'])
    expect(readsSnapshot(values, [])).toEqual({ ok: true, topics: {} })
    expect(readsSnapshot(new Map([['x', v('a'.repeat(300_000))]]), ['#'])).toMatchObject({ ok: false })
  })

  it('keeps only valid reactions, each id once, and their last run', () => {
    const made = makeReaction(input, 'r1', 5)
    const cleaned = cleanReactions([
      { ...made, lastRun: { at: 9, status: 'delivered', detail: 'ok' } },
      { ...made },
      { id: 'r2', name: 'no step', topic: 'x' },
      'junk',
    ])
    expect(cleaned).toHaveLength(1)
    expect(cleaned[0]).toMatchObject({
      id: 'r1',
      enabled: true,
      cooldown: 0,
      trusted: false,
      lastRun: { status: 'delivered' },
    })
    expect(cleaned[0].delivery).toEqual({ telegram: false, notify: false })
  })

  it('MQTT settings: valid filters only; enabled needs an address', () => {
    expect(cleanMqttSettings({ url: '', publishAllowed: ['a/#', 'b/#/c', 'a/#'] })).toEqual({
      url: '',
      publishAllowed: ['a/#'],
      publishConfirm: [],
      enabled: false,
    })
    expect(brokerUrlError('mqtt://192.168.1.10:1883')).toBeNull()
    expect(brokerUrlError('http://x')).toMatch(/mqtt/)
    expect(brokerUrlError('nonsense')).toMatch(/address/)
  })
})

describe('the gate', () => {
  const r = makeReaction({ name: 'r', topic: 'home/#', prompt: 'p', onlyChanges: true, cooldown: 10 }, 'r', 0)!

  it('skips retained, unchanged, and events inside the pause', () => {
    const gate = new Gate()
    expect(gate.skipReason(r, event('1', { retained: true }), 0)).toBe('retained')
    expect(gate.skipReason(r, event('1'), 0)).toBe('unchanged')
    expect(gate.skipReason(r, event('2'), 0)).toBeNull()
    expect(gate.skipReason(r, event('3'), 5_000)).toBe('pause')
    expect(gate.skipReason(r, event('4'), 11_000)).toBeNull()
  })

  it(`allows ${MODEL_RUNS_PER_HOUR} model runs an hour`, () => {
    const gate = new Gate()
    for (let i = 0; i < MODEL_RUNS_PER_HOUR; i++) expect(gate.takeModelRun('r', i)).toBe(true)
    expect(gate.takeModelRun('r', 100)).toBe(false)
    expect(gate.takeModelRun('r', 3_600_001)).toBe(true)
  })
})

describe('what a script returns', () => {
  it('null skips, true goes on, a text is the text', () => {
    expect(readDecision(null, 'e')).toEqual({ skip: true, publish: [] })
    expect(readDecision(true, 'e')).toEqual({ skip: false, text: 'e', publish: [] })
    expect(readDecision('hot', 'e')).toEqual({ skip: false, text: 'hot', publish: [] })
    expect(readDecision(42, 'e')).toEqual({ skip: false, text: '42', publish: [] })
  })

  it('an object: send, ask, publish; publish alone stops the chain', () => {
    expect(readDecision({ send: 'now' }, 'e')).toEqual({ skip: false, send: 'now', publish: [] })
    expect(readDecision({ ask: { t: 30 } }, 'e')).toEqual({ skip: false, text: '{"t":30}', publish: [] })
    expect(readDecision({ publish: { topic: 'home/fan/set', payload: 'ON' } }, 'e')).toEqual({
      skip: true,
      publish: [{ topic: 'home/fan/set', payload: 'ON' }],
    })
    expect('error' in readDecision([1], 'e')).toBe(true)
    expect('error' in readDecision({ publish: [{ payload: 1 }] }, 'e')).toBe(true)
  })

  it('the model gets the event as data, after the prompt', () => {
    const text = modelMessage('Explain it.', { topic: 'home/x', at: 0 }, '{"t":30}')
    expect(text.startsWith('Explain it.')).toBe(true)
    expect(text).toContain('MQTT topic home/x')
    expect(text).toMatch(/<event>\n\{"t":30\}\n<\/event>$/)
  })
})

describe('the model publishing (mqtt_publish)', () => {
  const settings = { publishAllowed: ['home/#'], publishConfirm: ['home/door/#', 'garage/set'] }

  it('free in the first list, confirm in the second (which wins when both cover it), else not at all', () => {
    expect(publishLevel('home/fan/set', settings)).toEqual({ ok: true, topic: 'home/fan/set', level: 'free' })
    expect(publishLevel('home/door/lock', settings)).toEqual({ ok: true, topic: 'home/door/lock', level: 'confirm' })
    expect(publishLevel('garage/set', settings)).toMatchObject({ level: 'confirm' })
    const no = publishLevel('office/light', settings)
    expect(no.ok === false && no.error).toMatch(/Allowed: home\/#, home\/door\/#, garage\/set/)
    expect(publishLevel('home/+/set', settings).ok).toBe(false)
  })
})

describe('the journal of a reaction', () => {
  const run = (at: number, over: Partial<ReactionRun> = {}): ReactionRun => ({
    at,
    status: 'silent',
    detail: '',
    ...over,
  })

  it("keeps last night's error under a sensor that speaks every second", () => {
    let runs = addRun(undefined, run(1, { status: 'error', detail: 'broken' }))
    for (let at = 2; at <= 500; at++) runs = addRun(runs, run(at, { payload: String(at) }))
    expect(runs).toEqual([
      { at: 500, status: 'silent', detail: '', payload: '500', count: 499, since: 2 },
      { at: 1, status: 'error', detail: 'broken' },
    ])
  })

  it('counts together only what is the same, and keeps a limited number', () => {
    let runs = addRun(undefined, run(1, { status: 'skipped', detail: 'pause' }))
    runs = addRun(runs, run(2, { status: 'skipped', detail: 'queue full' }))
    runs = addRun(runs, run(3, { status: 'delivered', detail: 'ON' }))
    runs = addRun(runs, run(4, { status: 'delivered', detail: 'ON' }))
    expect(runs).toHaveLength(4)
    for (let at = 5; at < 50; at++) runs = addRun(runs, run(at, { status: 'delivered' }))
    expect(runs).toHaveLength(RUNS_MAX)
  })

  it('a message in the pause does not hide the last real run', () => {
    const real = run(1, { status: 'delivered', detail: 'ON' })
    expect(shownRun(real, run(2, { status: 'skipped', detail: 'pause' }))).toBe(real)
    expect(shownRun(real, run(2, { status: 'error' })).status).toBe('error')
  })

  it('is read back from the storage, without what is not a run', () => {
    const runs = [run(3, { count: 2, since: 1, payload: 'x' }), { status: 'silent' }, 'junk']
    const [r] = cleanReactions([{ id: 'a', name: 'A', topic: 'home/x', pre: 'null', runs }])
    expect(r.runs).toEqual([{ at: 3, status: 'silent', detail: '', count: 2, since: 1, payload: 'x' }])
  })
})
