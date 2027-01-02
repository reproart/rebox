import { describe, expect, it } from 'vitest'
import { type CacheMessage, cacheDrop, cacheShare, recentCache, countedPrompt } from './cache-stats'

const answer = (input: number, cached: number | undefined, timestamp = 0): CacheMessage => ({
  role: 'assistant',
  timestamp,
  usage: { inputTokens: input, cachedInputTokens: cached },
})
const user: CacheMessage = { role: 'user' }

describe('cacheShare', () => {
  it('is the share of the input that came from the cache, rounded', () => {
    expect(cacheShare(answer(12340, 10100))).toEqual({ input: 12340, cached: 10100, percent: 82 })
    expect(cacheShare(answer(2000, 2000))?.percent).toBe(100)
  })

  it('is nothing when the provider did not say, which is not 0 %', () => {
    expect(cacheShare(answer(5000, undefined))).toBeNull()
    expect(cacheShare({ role: 'assistant' })).toBeNull()
    expect(cacheShare({ role: 'user', usage: { inputTokens: 5000, cachedInputTokens: 100 } })).toBeNull()
    expect(cacheShare({ ...answer(5000, 100), generating: true })).toBeNull()
  })

  it('says 0 % only where the provider could have cached, and any hit at any size', () => {
    expect(cacheShare(answer(300, 0))).toBeNull()
    expect(cacheShare(answer(1500, 0))?.percent).toBe(0)
    expect(cacheShare(answer(300, 128))?.percent).toBe(43)
  })

  it('never goes over 100 %', () => {
    expect(cacheShare(answer(1000, 1500))?.percent).toBe(100)
  })
})

describe('recentCache', () => {
  it('does not count the first answer of a chat, which has nothing to hit', () => {
    const chat = [user, answer(5000, 0), user, answer(5200, 5000), user, answer(5400, 5200)]
    expect(recentCache(chat)).toEqual({ percent: 96, answers: 2 })
  })

  it('weighs by tokens over the last five judged answers', () => {
    const chat: CacheMessage[] = [answer(3000, 0)]
    for (let i = 0; i < 6; i++) chat.push(user, answer(10_000, i === 0 ? 0 : 8000))
    // the last five: 8000 of 10000 each
    expect(recentCache(chat)).toEqual({ percent: 80, answers: 5 })
  })

  it('is nothing for a provider without numbers, or a chat of one answer', () => {
    expect(recentCache([user, answer(5000, undefined), user, answer(5000, undefined)])).toBeNull()
    expect(recentCache([user, answer(5000, 0)])).toBeNull()
    expect(recentCache([])).toBeNull()
  })
})

describe('cacheDrop', () => {
  const good = [user, answer(4000, 0), user, answer(4200, 3900), user, answer(4400, 4100), user, answer(4600, 4300)]
  it('reports a fall from a good share to a poor one', () => {
    expect(cacheDrop([...good, user, answer(4800, 200)])).toEqual({ before: 93, after: 4 })
  })

  it('is quiet while the cache holds, or the fall is mild', () => {
    expect(cacheDrop([...good, user, answer(4800, 4500)])).toBeNull()
    expect(cacheDrop([...good, user, answer(4800, 2900)])).toBeNull() // 60 %
  })

  it('is quiet when the answers before were poor anyway, or a pause explains it', () => {
    const poor = [user, answer(4000, 0), user, answer(4200, 500), user, answer(4400, 400), user, answer(4800, 100)]
    expect(cacheDrop(poor)).toBeNull()
    const paused = [
      user,
      answer(4000, 0, 0),
      user,
      answer(4200, 3900, 60_000),
      user,
      answer(4400, 4100, 120_000),
      user,
      answer(4800, 100, 120_000 + 6 * 60_000),
    ]
    expect(cacheDrop(paused)).toBeNull()
    // a short gap does not excuse it
    paused[paused.length - 1] = answer(4800, 100, 120_000 + 2 * 60_000)
    expect(cacheDrop(paused)).toEqual({ before: 93, after: 2 })
  })

  it('is quiet with too little to compare, or when the last answer carries no numbers', () => {
    expect(cacheDrop([user, answer(4000, 0), user, answer(4200, 100)])).toBeNull()
    expect(cacheDrop([...good, user, answer(4800, undefined)])).toBeNull()
  })
})

describe('countedPrompt', () => {
  const answer = (id: string, inputTokens?: number, tool = false) => ({
    id,
    role: 'assistant',
    usage: { inputTokens, outputTokens: 10 },
    contentParts: tool ? [{ type: 'tool-call' }, { type: 'text' }] : [{ type: 'text' }],
  })
  const all = new Set(['a', 'b', 'c'])
  it('is that of the last answer of one step: the sum of several steps says nothing', () => {
    expect(countedPrompt([answer('a', 500), answer('b', 900)], all)).toBe(910)
    expect(countedPrompt([answer('a', 500), answer('b', 9000, true)], all)).toBe(510)
    expect(countedPrompt([answer('a')], all)).toBeNull()
  })
  it('does not count what the model does not see any more', () => {
    const summary = { id: 'c', role: 'assistant', isSummary: true, timestamp: 9 }
    expect(countedPrompt([{ ...answer('a', 500), timestamp: 5 }, summary], all)).toBeNull()
    expect(countedPrompt([answer('a', 500), answer('b', 900)], new Set(['a']))).toBeNull()
  })
})
