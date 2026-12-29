import { makeReaction, type Reaction, type ReactionInput } from '@shared/reactions'
import { describe, expect, it, vi } from 'vitest'
import { getReactionsToolSet, MODEL_REACTIONS_MAX, type ReactionsAccess } from './reactions'

function setup(opts: { autopilot?: boolean; allow?: boolean; syntaxError?: boolean } = {}) {
  const reactions: Reaction[] = []
  const confirmed: ReactionInput[] = []
  const access: ReactionsAccess = {
    list: async () => reactions,
    status: async () => ({ state: 'connected', subscribed: [], publishAllowed: ['home/#'] }),
    test: vi.fn(async () =>
      opts.syntaxError
        ? [{ step: 'pre', ok: false, error: 'SyntaxError: unexpected token' }]
        : [{ step: 'pre', ok: true }]
    ),
    save: async (input, id) => {
      const r = makeReaction(input, id ?? `r${reactions.length}`, 0)
      if (!r) return { ok: false, error: 'bad' }
      const i = reactions.findIndex((x) => x.id === r.id)
      if (i >= 0) reactions[i] = r
      else reactions.push(r)
      return { ok: true, reaction: r }
    },
    setEnabled: async (id, enabled) => {
      const r = reactions.find((x) => x.id === id)
      if (r) r.enabled = enabled
    },
    remove: async (id) => {
      const i = reactions.findIndex((x) => x.id === id)
      if (i < 0) return false
      reactions.splice(i, 1)
      return true
    },
    confirm: async (_what, input) => {
      confirmed.push(input)
      return opts.allow !== false
    },
    autopilot: () => opts.autopilot === true,
    madeLastHour: () => 0,
    noteMade: vi.fn(),
  }
  const set = getReactionsToolSet(access)
  // biome-ignore lint/suspicious/noExplicitAny: tool() executes are typed loosely
  const call = (name: string, input: unknown): Promise<any> =>
    // biome-ignore lint/suspicious/noExplicitAny: tool() executes are typed loosely
    (set.tools as any)[name].execute(input, { toolCallId: 't', messages: [] })
  return { reactions, confirmed, access, call }
}

const hot = { name: 'Hot', topic: 'home/+/temp', pre: 'event.json.t > 28', telegram: true }

describe('the model makes reactions', () => {
  it('after the user confirms; made by the model', async () => {
    const t = setup()
    const out = await t.call('reaction_create', hot)
    expect(out).toMatchObject({ id: 'r0', steps: 'pre script', mqtt: 'connected' })
    expect(t.confirmed[0]).toMatchObject({ name: 'Hot', delivery: { telegram: true } })
    expect(t.reactions[0].createdBy).toBe('model')
  })

  it('not when the user says no, nor with a script that does not parse', async () => {
    expect(await setup({ allow: false }).call('reaction_create', hot)).toMatchObject({
      error: expect.stringMatching(/did not allow/),
    })
    const broken = setup({ syntaxError: true })
    expect(await broken.call('reaction_create', hot)).toMatchObject({ error: expect.stringMatching(/does not parse/) })
    expect(broken.confirmed).toHaveLength(0)
  })

  it('on the autopilot: no Telegram or MQTT, a notification instead', async () => {
    const t = setup({ autopilot: true })
    const out = await t.call('reaction_create', { ...hot, mqtt_topic: 'home/say' })
    expect(out.note).toMatch(/autopilot/)
    expect(t.reactions[0].delivery).toEqual({ telegram: false, notify: true })
  })

  it(`at most ${MODEL_REACTIONS_MAX} of its own`, async () => {
    const t = setup()
    for (let i = 0; i < MODEL_REACTIONS_MAX; i++) await t.call('reaction_create', { ...hot, name: `H${i}` })
    expect(await t.call('reaction_create', hot)).toMatchObject({ error: expect.stringMatching(/already made/) })
  })

  it("changes only its own; the user's are left alone", async () => {
    const t = setup()
    await t.access.save({ name: 'Mine', topic: 'a', pre: 'true' }, 'user1')
    expect(await t.call('reaction_update', { id: 'user1', action: 'delete' })).toMatchObject({
      error: expect.stringMatching(/user's own/),
    })
    await t.call('reaction_create', hot)
    expect(await t.call('reaction_update', { id: 'r1', action: 'pause' })).toEqual({ id: 'r1', enabled: false })
    expect(
      await t.call('reaction_update', { id: 'r1', action: 'change', pre: 'event.json.t > 30', prompt: 'Explain' })
    ).toMatchObject({
      changed: true,
      steps: 'pre script → model',
    })
    expect(t.reactions.find((r) => r.id === 'r1')).toMatchObject({
      name: 'Hot',
      topic: 'home/+/temp',
      pre: 'event.json.t > 30',
    })
  })

  it('reaction_test passes the draft and the sample to the sandbox', async () => {
    const t = setup()
    await t.call('reaction_test', { pre: 'true', message_topic: 'home/k/temp', payload: '{"t":1}' })
    expect(t.access.test).toHaveBeenCalledWith(
      { topic: 'home/k/temp', pre: 'true', prompt: undefined, post: undefined },
      { topic: 'home/k/temp', payload: '{"t":1}' }
    )
  })
})
