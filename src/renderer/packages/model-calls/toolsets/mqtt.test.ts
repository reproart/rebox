import { describe, expect, it, vi } from 'vitest'
import { getMqttToolSet, type MqttAccess } from './mqtt'

function setup(over: Partial<MqttAccess> = {}) {
  const calls: unknown[] = []
  const access: MqttAccess = {
    source: 'chat',
    from: 'c1',
    publish: vi.fn(async (req) => {
      calls.push(req)
      if (req.topic.startsWith('home/door/') && !req.confirmed) {
        return {
          ok: false as const,
          error: 'confirm',
          needsConfirm: { topic: req.topic, payload: req.payload, retain: req.retain },
        }
      }
      return { ok: true as const, topic: req.topic }
    }),
    read: async () => ({
      ok: true as const,
      messages: [{ topic: 'home/k/temp', payload: '22', at: Date.now() - 5000, retained: true }],
    }),
    confirm: vi.fn(async () => true),
    ...over,
  }
  const set = getMqttToolSet(access)
  // biome-ignore lint/suspicious/noExplicitAny: tool() executes are typed loosely
  const call = (name: string, input: unknown): Promise<any> =>
    // biome-ignore lint/suspicious/noExplicitAny: tool() executes are typed loosely
    (set.tools as any)[name].execute(input, { toolCallId: 't', messages: [] })
  return { access, calls, call }
}

describe('mqtt_publish', () => {
  it('publishes with the chat as its source', async () => {
    const t = setup()
    expect(await t.call('mqtt_publish', { topic: 'home/fan/set', payload: 'ON' })).toEqual({
      published: true,
      topic: 'home/fan/set',
    })
    expect(t.calls[0]).toEqual({ topic: 'home/fan/set', payload: 'ON', retain: false, source: 'chat', from: 'c1' })
    expect(t.access.confirm).not.toHaveBeenCalled()
  })

  it('a topic that needs a yes: asks, then publishes as confirmed', async () => {
    const t = setup()
    expect(await t.call('mqtt_publish', { topic: 'home/door/lock', payload: 'LOCK' })).toEqual({
      published: true,
      topic: 'home/door/lock',
    })
    expect(t.access.confirm).toHaveBeenCalledWith(
      { topic: 'home/door/lock', payload: 'LOCK', retain: false },
      undefined
    )
    expect(t.calls[1]).toMatchObject({ confirmed: true })
  })

  it('a no is final', async () => {
    const t = setup({ confirm: vi.fn(async () => false) })
    expect(await t.call('mqtt_publish', { topic: 'home/door/lock', payload: 'LOCK' })).toEqual({
      error: 'The user did not allow this message. Do not retry it.',
    })
    expect(t.calls).toHaveLength(1)
  })

  it('a refusal reaches the model as an error', async () => {
    const t = setup({ publish: async () => ({ ok: false, error: 'Publishing to office/x is not allowed.' }) })
    expect(await t.call('mqtt_publish', { topic: 'office/x', payload: '1' })).toEqual({
      error: 'Publishing to office/x is not allowed.',
    })
  })
})

describe('mqtt_read', () => {
  it('the last message, how long ago, whether the broker keeps it', async () => {
    expect(await setup().call('mqtt_read', { topic: 'home/k/temp' })).toEqual({
      messages: [{ topic: 'home/k/temp', payload: '22', received: '5 s ago', kept_by_broker: true }],
    })
  })
})
