import type { Message, Session } from '@shared/types'
import type { ModelDependencies } from '@shared/types/adapters'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  kept: {} as Record<string, unknown>,
  fail: false,
  sessions: {} as Record<string, unknown>,
}))
vi.mock('@/platform', () => ({ default: { type: 'desktop' } }))
vi.mock('@/stores/settingsStore', () => ({ settingsStore: { getState: () => h.settings } }))
vi.mock('@/stores/chatStore', () => ({ getSession: async (id: string) => h.sessions[id] }))
vi.mock('@/packages/model-registry', () => ({
  getRegistrySync: () => ({
    claude: {
      'claude-opus-4-8': { modelId: 'claude-opus-4-8', name: 'Opus', price: { input: 5, output: 25, cacheRead: 0.5 } },
    },
    deepseek: { 'deepseek-v4-pro': { modelId: 'deepseek-v4-pro', price: { input: 0.66, output: 1.98 } } },
    openrouter: { 'x/free': { modelId: 'x/free', price: { input: 0, output: 0 } } },
  }),
}))
vi.mock('@/storage', () => ({
  StorageKey: { Spending: 'spending' },
  default: {
    getItem: async (key: string, initial: unknown) => {
      if (h.fail) throw new Error('no storage')
      return h.kept[key] ?? initial
    },
    setItemNow: async (key: string, value: unknown) => {
      h.kept[key] = value
    },
  },
}))

import { AnswerMeter, billingFor, helperMeter, metered, recordPictures, savedCost } from '.'
import { answerCost } from './billing'
import { forgetChats, loadSpending, record, spendingStore } from './store'

const usage = { inputTokens: 1_000_000, outputTokens: 100_000, cachedInputTokens: 500_000 }
const answer = (over: Partial<Message>): Message =>
  ({ id: Math.random().toString(), role: 'assistant', contentParts: [], ...over }) as Message
const session = (id: string, messages: Message[] = []) => ({ id, name: id, messages }) as unknown as Session
const chatOf = (id: string) => spendingStore.getState().chats[id]
const settled = () => record({ at: 0, purpose: 'service' })
const step = (ref: { provider: string; modelId: string }, meter: object, s: object, given?: object) =>
  metered({} as ModelDependencies, ref as never, meter as never).onStep?.(s, given)
const OPUS = { provider: 'claude', modelId: 'claude-opus-4-8' }

beforeEach(() => {
  h.settings = {
    providers: {
      claude: { apiKey: 'k' },
      home: {
        apiHost: 'http://192.168.1.5:8000/v1',
        models: [{ modelId: 'own' }, { modelId: 'rented', price: { input: 1, output: 2 } }],
      },
      far: { apiHost: 'https://models.example.com/v1', models: [{ modelId: 'm' }] },
    },
  }
  h.sessions = {}
})

describe('whether a step has a price', () => {
  const kind = (p: string, m: string) => billingFor(p, m).kind
  it('from the catalogue, for the model itself or a dated build of it, never for a sister', () => {
    expect(kind('claude', 'claude-opus-4-8')).toBe('price')
    expect(kind('claude', 'claude-opus-4-8-20261101')).toBe('price')
    expect(kind('claude', 'claude-opus-4-8-mini')).toBe('unknown')
    expect(kind('claude', 'claude-opus-5')).toBe('unknown')
  })
  it('none at home, unless the user gave one; unknown on a far server', () => {
    expect(kind('home', 'own')).toBe('free')
    expect(billingFor('home', 'rented')).toMatchObject({ kind: 'price', price: { input: 1, output: 2 } })
    expect(kind('ollama', 'qwen')).toBe('free')
    expect(kind('far', 'm')).toBe('unknown')
    expect(kind('openrouter', 'x/free')).toBe('free')
  })
  it('none by subscription', () => {
    h.settings = { providers: { claude: { activeAuthMode: 'oauth', oauth: { accessToken: 't' } } } }
    expect(kind('claude', 'claude-opus-4-8')).toBe('subscription')
  })
  it('double for DeepSeek at the peak hours', () => {
    const at = (iso: string) => billingFor('deepseek', 'deepseek-v4-pro', new Date(iso).getTime())
    expect(at('2027-01-06T02:00:00Z')).toMatchObject({ factor: 2 })
    expect(at('2027-01-06T12:00:00Z')).toMatchObject({ factor: 1 })
  })
})

describe('an answer', () => {
  it('has its steps and the work of the agent, each counted once to the chat and the month', async () => {
    const meter = new AnswerMeter('a', OPUS, session('a'))
    step(OPUS, meter, { usage })
    step(OPUS, meter, { usage })
    // the agent runs on the chat's own model, with a meter of its own
    step(OPUS, meter, { usage }, helperMeter(meter))
    const cost = meter.finish()
    // 0.5 M new at $5, 0.5 M cached at $0.5, 0.1 M out at $25
    expect(cost).toMatchObject({ usd: 10.5, helpers: 5.25, helperCalls: 1 })
    await settled()
    expect(chatOf('a')).toMatchObject({ usd: { answer: 10.5, agent: 5.25 }, answers: 1, saved: 6.75, unknown: 0 })
  })
  it('takes the word of OpenRouter', () => {
    const meter = new AnswerMeter('or', { provider: 'openrouter', modelId: 'some/model' }, session('or'))
    const s = { usage, providerMetadata: { openrouter: { usage: { cost: 0.0041 } } } }
    step({ provider: 'openrouter', modelId: 'some/model' }, meter, s)
    expect(meter.finish()).toMatchObject({ usd: 0.0041, exact: true })
  })
  it('without a price is counted as such, and one from home not at all', async () => {
    const far = new AnswerMeter('b', { provider: 'far', modelId: 'm' }, session('b'))
    step({ provider: 'far', modelId: 'm' }, far, { usage })
    const agent = helperMeter(far)
    for (let i = 0; i < 5; i++) step({ provider: 'far', modelId: 'm' }, far, { usage }, agent)
    expect(far.finish()).toMatchObject({ usd: 0, none: 'unknown' })
    const own = new AnswerMeter('own', { provider: 'home', modelId: 'own' }, session('own'))
    step({ provider: 'home', modelId: 'own' }, own, { usage })
    expect(own.finish()).toMatchObject({ none: 'free' })
    await settled()
    // the answer, and the agent once, whatever its steps
    expect(chatOf('b')).toMatchObject({ unknown: 2, answers: 0 })
    expect(chatOf('own')).toBeUndefined()
  })
  it('that was stopped says that the last request is missing', async () => {
    const meter = new AnswerMeter('cut', OPUS, session('cut'))
    expect(meter.finish(true)).toEqual({ usd: 0, cut: true })
    expect(new AnswerMeter('cut', { provider: 'home', modelId: 'own' }, session('cut')).finish(true)).toBeUndefined()
    await settled()
    expect(chatOf('cut').cut).toBe(1)
  })
  it('never fails for the counting', () => {
    expect(() => step(OPUS, null as never, null as never)).not.toThrow()
  })
})

describe('a chat from before the counting', () => {
  const old = answer({ aiProvider: 'claude' as never, model: 'Claude (Opus)', usage })
  it('is worked out from its tokens, its chapters and other versions included', () => {
    expect(answerCost(old)).toMatchObject({ usd: 5.25, guessed: true })
    const s = {
      ...session('old', [old]),
      threads: [{ messages: [answer({ ...old, id: 't' })] }],
      messageForksHash: { x: { lists: [{ messages: [answer({ ...old, id: 'f' }), old] }] } },
    } as unknown as Session
    expect(savedCost(s)).toEqual({ usd: 15.75, answers: 3 })
    expect(savedCost(session('none', [answer({})]))).toBeUndefined()
  })
  it('brings that sum along once, by an answer or by a call of the app', async () => {
    const s = session('old', [old])
    for (let i = 0; i < 2; i++) {
      const meter = new AnswerMeter('old', OPUS, s)
      step(OPUS, meter, { usage })
      meter.finish()
    }
    h.sessions = { named: session('named', [old]) }
    step(OPUS, { purpose: 'service', sessionId: 'named' }, { usage })
    await settled()
    expect(chatOf('old')).toMatchObject({ before: { usd: 5.25, answers: 1 }, answers: 2, usd: { answer: 10.5 } })
    expect(chatOf('named')).toMatchObject({ before: { usd: 5.25 }, usd: { service: 5.25 } })
  })
})

it('counts pictures without a sum, and not those of an own server', async () => {
  recordPictures({ provider: 'openai', modelId: 'gpt-image-2' }, 2, 'pic')
  recordPictures({ provider: 'home', modelId: 'own' }, 2, 'pic')
  await settled()
  expect(chatOf('pic')).toMatchObject({ pictures: 2, usd: {} })
})

it('is kept, and forgets a deleted chat but not what its month cost', async () => {
  await settled()
  const before = JSON.stringify(spendingStore.getState().months)
  await forgetChats(new Set())
  expect(chatOf('a')).toBeDefined()
  await forgetChats(new Set(['b']))
  expect(Object.keys(spendingStore.getState().chats)).toEqual(['b'])
  expect(JSON.stringify((h.kept.spending as { months: unknown }).months)).toBe(before)
  await loadSpending()
})

it('does not write over sums that could not be read', async () => {
  vi.resetModules()
  const fresh = await import('./store')
  const kept = JSON.stringify(h.kept)
  h.fail = true
  await fresh.record({ at: Date.now(), purpose: 'answer', usd: 1 })
  expect(JSON.stringify(h.kept)).toBe(kept)
  h.fail = false
  await fresh.record({ at: Date.now(), purpose: 'answer', usd: 1, sessionId: 'later' })
  expect(Object.keys(fresh.spendingStore.getState().chats)).toContain('b')
})
