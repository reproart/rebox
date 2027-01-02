import { describe, expect, it } from 'vitest'
import {
  chatUsd,
  costTotal,
  emptySpending,
  formatUsd,
  monthOf,
  priceStep,
  spend,
  stepCost,
  stepTokens,
  sumUsd,
  withStep,
  priceStepAhead,
  type StepTokens,
} from './spending'

const opus = { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }
const usage = {
  inputTokens: 12_340,
  outputTokens: 620,
  inputTokenDetails: { cacheReadTokens: 10_100, cacheWriteTokens: 2_240 },
}
const near = (n: number) => expect.closeTo(n, 8)

describe('the price of a step', () => {
  it('takes what is from the cache, written to it and new each at its own price', () => {
    const tokens = stepTokens(usage)
    expect(tokens).toEqual({ input: 12_340, cached: 10_100, written: 2_240, output: 620, reasoning: 0 })
    expect(stepCost(tokens as never, opus)).toEqual({
      fresh: near(0.014),
      cached: near(0.00505),
      output: near(0.0155),
      total: near(0.03455),
      uncached: near(0.0772),
    })
  })
  it('counts a model without a price for its cache as if there were none', () => {
    const t = stepTokens({ inputTokens: 1000, outputTokens: 0, cachedInputTokens: 1000 })
    expect(stepCost(t as never, { input: 2, output: 4 }).total).toBeCloseTo(0.002)
  })
  it('is dearer for a long request, all of it', () => {
    const price = { input: 2, output: 12, cacheRead: 0.2, tiers: [{ over: 200_000, input: 4, output: 18 }] }
    const at = (n: number) => stepCost(stepTokens({ inputTokens: n, outputTokens: 1000 }) as never, price).total
    expect(at(200_000)).toBeCloseTo(0.412)
    expect(at(200_001)).toBeCloseTo(0.818004)
  })
  it('doubles at the peak hours, and thinks at the price of thinking', () => {
    const t = stepTokens({ inputTokens: 1000, outputTokens: 1000, outputTokenDetails: { reasoningTokens: 400 } })
    const price = { input: 1, output: 2, reasoning: 3 }
    expect(stepCost(t as never, price).total).toBeCloseTo(0.0034)
    expect(stepCost(t as never, price, 2).total).toBeCloseTo(0.0068)
  })
  it('is unknown without numbers, and the word of a provider that names it', () => {
    const billing = { kind: 'price' as const, price: opus }
    expect(stepTokens(undefined)).toBeNull()
    expect(priceStep({}, billing).usd).toBeUndefined()
    expect(priceStep(usage, billing, 0.0041)).toMatchObject({ usd: 0.0041, exact: true })
    expect(priceStep(usage, { kind: 'unknown' }, 0.0041).usd).toBe(0.0041)
    expect(priceStep(usage, { kind: 'subscription' }, 0.0041).usd).toBeUndefined()
  })
})

describe('the cost of an answer', () => {
  const priced = priceStep(usage, { kind: 'price', price: opus })
  it('adds up its steps', () => {
    const two = withStep(withStep(undefined, priced), priced)
    expect(two).toMatchObject({ usd: near(0.0691), tokens: { input: 24_680 }, price: { input: 5, output: 25 } })
    expect(two.exact).toBeUndefined()
    expect(costTotal({ ...two, helpers: 0.01 })).toBeCloseTo(0.0791)
  })
  it('is exact only when every step was', () => {
    const exact = priceStep(usage, { kind: 'unknown' }, 0.004)
    expect(withStep(withStep(undefined, exact), exact).exact).toBe(true)
    expect(withStep(withStep(undefined, exact), priced).exact).toBeUndefined()
  })
  it('says why there is none', () => {
    for (const kind of ['free', 'subscription', 'unknown'] as const)
      expect(withStep(undefined, priceStep(usage, { kind }))).toMatchObject({ usd: 0, none: kind })
    expect(withStep(undefined, priceStep({}, { kind: 'price', price: opus })).none).toBe('unknown')
  })
})

describe('the sums', () => {
  const at = new Date(2027, 0, 1, 12).getTime()
  it('are kept by month, model and chat, with what was before the chat was counted', () => {
    let d = emptySpending()
    d = spend(
      d,
      { at, sessionId: 'c', model: 'claude/opus', purpose: 'answer', usd: 0.03, saved: 0.04 },
      { usd: 0.2, answers: 5 }
    )
    d = spend(d, { at, sessionId: 'c', model: 'claude/opus', purpose: 'answer', answers: 1 }, { usd: 9, answers: 9 })
    d = spend(d, { at, sessionId: 'c', model: 'deepseek/flash', purpose: 'agent', usd: 0.01 })
    d = spend(d, { at, purpose: 'service', usd: 0.005, model: 'deepseek/flash' })
    d = spend(d, { at, sessionId: 'c', purpose: 'answer', pictures: 1, unknown: 1 })
    const month = d.months['2027-01']
    expect(month.models).toEqual({
      'claude/opus': { usd: 0.03, answers: 1 },
      'deepseek/flash': { usd: near(0.015), answers: 0 },
    })
    expect(sumUsd(month)).toBeCloseTo(0.045)
    expect(d.chats.c).toMatchObject({ answers: 1, pictures: 1, unknown: 1, before: { usd: 0.2, answers: 5 } })
    expect(chatUsd(d.chats.c)).toBeCloseTo(0.24)
  })
  it('follow the month of the user', () => {
    expect(monthOf(new Date(2026, 11, 31, 23, 59).getTime())).toBe('2026-12')
    expect(monthOf(new Date(2027, 0, 1, 0, 0).getTime())).toBe('2027-01')
  })
})

it('writes money so that it says something', () => {
  const as = (n: number) => formatUsd(n)
  expect([0.00000001, 0.00041, 0.0041, 0.0346, 0.0999, 0.1, 0.56, 7.4, 120].map(as)).toEqual([
    '<$0.0001',
    '$0.00041',
    '$0.0041',
    '$0.035',
    '$0.100',
    '$0.10',
    '$0.56',
    '$7.40',
    '$120.00',
  ])
})

describe('a cache kept for an hour', () => {
  const price = {
    input: 1,
    output: 5,
    cacheRead: 0.1,
    cacheWrite: 1.25,
    tiers: [{ over: 100_000, input: 5, output: 25, cacheWrite: 6.25 }],
  }
  const usage = (input: number, written: number, hour: number) => ({
    inputTokens: input,
    outputTokens: 0,
    inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: written },
    raw: { cache_creation: { ephemeral_1h_input_tokens: hour } },
  })
  it('costs twice the input to write', () => {
    const cost = (u: object) => stepCost(stepTokens(u) as StepTokens, price).total * 1e6
    expect(cost(usage(1000, 1000, 0))).toBeCloseTo(1250)
    expect(cost(usage(1000, 1000, 600))).toBeCloseTo(600 * 2 + 400 * 1.25)
    expect(cost(usage(200_000, 200_000, 200_000))).toBeCloseTo(200_000 * 10)
  })
})

describe('a dearer price for a long request', () => {
  const haiku = { input: 0.1, output: 0.5, tiers: [{ over: 100_000, input: 0.5, output: 2.5 }] }
  it('is told of when it is near, and when it is there', () => {
    expect(priceStepAhead(79_999, haiku)).toBeUndefined()
    expect(priceStepAhead(80_000, haiku)).toMatchObject({ state: 'near', over: 100_000, times: 5 })
    expect(priceStepAhead(100_000, haiku)?.state).toBe('near')
    expect(priceStepAhead(100_001, haiku)?.state).toBe('over')
    expect(priceStepAhead(900_000, { input: 2, output: 10 })).toBeUndefined()
    expect(priceStepAhead(900_000, undefined)).toBeUndefined()
  })
  it('names the one that holds when there are several', () => {
    const tiers = [
      { over: 200_000, input: 3, output: 1 },
      { over: 100_000, input: 2, output: 1 },
    ]
    expect(priceStepAhead(150_000, { input: 1, output: 1, tiers })).toMatchObject({
      state: 'over',
      over: 100_000,
      times: 2,
    })
    expect(priceStepAhead(250_000, { input: 1, output: 1, tiers })).toMatchObject({ over: 200_000, times: 3 })
  })
})

it('what OpenAI wrote to its cache is found where the SDK does not look', () => {
  const usage = { inputTokens: 1000, outputTokens: 1, raw: { input_tokens_details: { cache_write_tokens: 300 } } }
  expect(stepTokens(usage)).toMatchObject({ input: 1000, cached: 0, written: 300 })
  expect(stepTokens({ ...usage, inputTokenDetails: { cacheWriteTokens: 200 } })?.written).toBe(200)
})
