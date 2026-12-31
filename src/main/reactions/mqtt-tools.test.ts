// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { MQTT_PUBLISH_PER_MINUTE } from '../../shared/reactions'
import { MqttTools, type MqttToolsDeps } from './mqtt-tools'

function setup(over: Partial<MqttToolsDeps> = {}, retainedOnSubscribe: Record<string, string> = {}) {
  const published: { topic: string; payload: string; retain: boolean }[] = []
  const subs: string[] = []
  let tools: MqttTools
  const deps: MqttToolsDeps = {
    connected: () => true,
    settings: () => ({ publishAllowed: ['home/#'], publishConfirm: ['home/door/#'] }),
    publish: async (topic, payload, retain) => {
      published.push({ topic, payload, retain })
    },
    subscribedFilters: () => ['home/+/temp'],
    subscribe: async (f) => {
      subs.push(`+${f}`)
      for (const [topic, payload] of Object.entries(retainedOnSubscribe)) {
        queueMicrotask(() => tools.onMessage({ topic, payload, at: 1, retained: true }))
      }
    },
    unsubscribe: async (f) => {
      subs.push(`-${f}`)
    },
    onLog: () => undefined,
    now: () => 1000,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 30))),
    ...over,
  }
  tools = new MqttTools(deps)
  return { tools, published, subs }
}

describe('mqtt_publish', () => {
  it('publishes to a topic of the first list, and writes it in the journal', async () => {
    const t = setup()
    expect(await t.tools.publish({ topic: 'home/fan/set', payload: 'ON', source: 'chat', from: 'c1' })).toEqual({
      ok: true,
      topic: 'home/fan/set',
    })
    expect(t.published).toEqual([{ topic: 'home/fan/set', payload: 'ON', retain: false }])
    expect(t.tools.journal()[0]).toMatchObject({ source: 'chat', from: 'c1', topic: 'home/fan/set', ok: true })
  })

  it('a topic of the second list: a chat is asked to confirm, Telegram and tasks are refused', async () => {
    const t = setup()
    expect(await t.tools.publish({ topic: 'home/door/lock', payload: { lock: true }, source: 'chat' })).toEqual({
      ok: false,
      error: 'The user has to confirm this.',
      needsConfirm: { topic: 'home/door/lock', payload: '{"lock":true}', retain: false },
    })
    expect(await t.tools.publish({ topic: 'home/door/lock', payload: 'x', source: 'telegram' })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/not Telegram/),
    })
    expect(t.published).toEqual([])
    expect(
      await t.tools.publish({ topic: 'home/door/lock', payload: 'x', source: 'chat', confirmed: true })
    ).toMatchObject({
      ok: true,
    })
  })

  it('refuses a topic in neither list, and when not connected', async () => {
    expect(await setup().tools.publish({ topic: 'office/x', payload: '1', source: 'chat' })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/not allowed/),
    })
    expect(
      await setup({ connected: () => false }).tools.publish({ topic: 'home/x', payload: '1', source: 'chat' })
    ).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Not connected/),
    })
  })

  it(`at most ${MQTT_PUBLISH_PER_MINUTE} a minute from one chat`, async () => {
    const t = setup()
    for (let i = 0; i < MQTT_PUBLISH_PER_MINUTE; i++)
      await t.tools.publish({ topic: 'home/x', payload: `${i}`, source: 'chat', from: 'c' })
    expect(await t.tools.publish({ topic: 'home/x', payload: 'more', source: 'chat', from: 'c' })).toMatchObject({
      ok: false,
    })
    expect(await t.tools.publish({ topic: 'home/x', payload: 'other chat', source: 'chat', from: 'd' })).toMatchObject({
      ok: true,
    })
  })
})

describe('mqtt_read', () => {
  it('a topic listened to: the last message seen, no subscription', async () => {
    const t = setup()
    t.tools.onMessage({ topic: 'home/kitchen/temp', payload: '21', at: 5, retained: false })
    t.tools.onMessage({ topic: 'home/kitchen/temp', payload: '22', at: 6, retained: false })
    expect(await t.tools.read('home/kitchen/temp')).toEqual({
      ok: true,
      messages: [{ topic: 'home/kitchen/temp', payload: '22', at: 6, retained: false }],
    })
    expect(t.subs).toEqual([])
  })

  it('another topic: a short subscription brings its retained state, then it is dropped', async () => {
    const t = setup({}, { 'home/door/state': 'closed' })
    const out = await t.tools.read('home/door/state')
    expect(out).toMatchObject({ ok: true, messages: [{ payload: 'closed', retained: true }] })
    expect(t.subs).toEqual(['+home/door/state', '-home/door/state'])
    expect(t.tools.isTemporary('home/door/state')).toBe(false)
  })

  it('a subscription the broker refuses is an answer, not a crash', async () => {
    const t = setup({ subscribe: () => Promise.reject(new Error('Not authorized')) })
    expect(await t.tools.read('secret/x')).toEqual({
      ok: false,
      error: 'The broker did not let Rebox subscribe to secret/x: Not authorized',
    })
    expect(t.tools.isTemporary('secret/x')).toBe(false)
  })

  it('a filter collects what the broker keeps; nothing: says why', async () => {
    const t = setup({}, { 'garden/a': '1', 'garden/b': '2' })
    const out = await t.tools.read('garden/#')
    expect(out.ok && out.messages.map((m) => m.topic)).toEqual(['garden/a', 'garden/b'])
    const none = await setup().tools.read('nobody/here')
    expect(none).toMatchObject({ ok: true, messages: [], note: expect.stringMatching(/keeps no message/) })
  })
})
