import type { Message } from '@shared/types'
import { describe, expect, it } from 'vitest'
import { keepBudgetTokens, splitForCompaction } from './compaction-split'

const m = (id: string, role: Message['role'], extra: Partial<Message> = {}): Message => ({
  id,
  role,
  contentParts: [{ type: 'text', text: id }],
  ...extra,
})
// 1 token per message keeps the arithmetic obvious; tests that need a big tail say so
const perMessage =
  (n = 1) =>
  (messages: Message[]) =>
    messages.length * n
const all = (messages: Message[]) => new Set(messages.map((x) => x.id))

const chat = [
  m('s', 'system'),
  m('u1', 'user'),
  m('a1', 'assistant'),
  m('u2', 'user'),
  m('a2', 'assistant'),
  m('u3', 'user'),
  m('a3', 'assistant'),
  m('u4', 'user'),
  m('a4', 'assistant'),
]

describe('splitForCompaction', () => {
  it('keeps the last two exchanges and summarizes what is before them', () => {
    const split = splitForCompaction(chat, all(chat), 2, 1000, perMessage())
    expect(chat[split.tailStart].id).toBe('u3')
    expect(chat[split.boundaryIndex].id).toBe('a2')
  })

  it('keeps nothing when asked for zero: the cut is after the last message', () => {
    const split = splitForCompaction(chat, all(chat), 0, 1000, perMessage())
    expect(split.tailStart).toBe(-1)
    expect(chat[split.boundaryIndex].id).toBe('a4')
  })

  it('keeps fewer exchanges when there is not enough before them to summarize', () => {
    const short = chat.slice(0, 5) // system, 2 exchanges
    const split = splitForCompaction(short, all(short), 2, 1000, perMessage())
    expect(short[split.tailStart].id).toBe('u2')
    expect(short[split.boundaryIndex].id).toBe('a1')
    const one = chat.slice(0, 3) // system, 1 exchange: nothing can stay
    expect(splitForCompaction(one, all(one), 2, 1000, perMessage()).tailStart).toBe(-1)
  })

  it('drops exchanges that do not fit the token budget, down to none', () => {
    // each message 100 tokens: two exchanges are 400, one is 200
    expect(chat[splitForCompaction(chat, all(chat), 2, 250, perMessage(100)).tailStart].id).toBe('u4')
    expect(splitForCompaction(chat, all(chat), 2, 100, perMessage(100)).tailStart).toBe(-1)
  })

  it('counts only messages the model gets, and not an earlier summary as something to summarize', () => {
    const list = [
      m('u1', 'user'),
      m('a1', 'assistant'),
      m('u2', 'user'),
      m('a2', 'assistant'),
      m('sum', 'assistant', { isSummary: true }),
      m('u3', 'user'),
      m('a3', 'assistant'),
    ]
    // u1 and a1 were summarized before: they are not in the context any more
    const inContext = new Set(['sum', 'u2', 'a2', 'u3', 'a3'])
    const split = splitForCompaction(list, inContext, 2, 1000, perMessage())
    // two exchanges would leave only the old summary to summarize, so one is kept (u3, a3) and
    // the summary, u2 and a2 are summarized
    expect(list[split.tailStart].id).toBe('u3')
    expect(list[split.boundaryIndex].id).toBe('a2')
  })

  it('skips an earlier summary when it finds the last message to summarize', () => {
    const list = [
      m('u1', 'user'),
      m('a1', 'assistant'),
      m('sum', 'assistant', { isSummary: true }),
      m('u2', 'user'),
      m('a2', 'assistant'),
    ]
    const split = splitForCompaction(list, all(list), 1, 1000, perMessage())
    expect(list[split.tailStart].id).toBe('u2')
    expect(list[split.boundaryIndex].id).toBe('a1')
  })

  it('does not take error messages or a streaming reply for the start of an exchange', () => {
    const list = [
      m('u1', 'user'),
      m('a1', 'assistant'),
      m('u2', 'user'),
      m('a2', 'assistant'),
      m('u3', 'user', { error: 'boom' }),
      m('a3', 'assistant', { generating: true }),
    ]
    const split = splitForCompaction(list, all(list), 1, 1000, perMessage())
    expect(list[split.tailStart].id).toBe('u2')
  })

  it('handles an empty chat', () => {
    expect(splitForCompaction([], new Set(), 2, 1000, perMessage())).toEqual({ boundaryIndex: -1, tailStart: -1 })
  })
})

describe('keepBudgetTokens', () => {
  it('is 15% of the window, at most 8000', () => {
    expect(keepBudgetTokens(32_000)).toBe(4800)
    expect(keepBudgetTokens(200_000)).toBe(8000)
    expect(keepBudgetTokens(undefined)).toBe(8000)
  })
})
