import { describe, expect, it } from 'vitest'
import type { Message, SessionThread } from '../types'
import { estimateRequestOverhead, requestOverheadOf } from './request-overhead'

const answer = (id: string, requestOverhead?: number): Message => ({
  id,
  role: 'assistant',
  contentParts: [{ type: 'text', text: id }],
  ...(requestOverhead === undefined ? {} : { requestOverhead }),
})
const thread = (messages: Message[]) => ({ id: 't', name: 't', messages, createdAt: 1 }) as SessionThread

describe('requestOverheadOf', () => {
  it('is that of the newest answer, once: a long chat has no more of it than a short one', () => {
    expect(requestOverheadOf({ messages: [answer('a', 900), answer('b', 1200), answer('c')] })).toBe(1200)
  })

  it('goes down again when the tools were switched off', () => {
    expect(requestOverheadOf({ messages: [answer('a', 9000), answer('b', 0)] })).toBe(0)
  })

  it('is that of the chapter before for a chapter without an answer, and nothing for a new chat', () => {
    expect(requestOverheadOf({ messages: [], threads: [thread([answer('a', 5)]), thread([answer('b', 700)])] })).toBe(
      700
    )
    expect(requestOverheadOf({ messages: [] })).toBe(0)
    expect(requestOverheadOf(null)).toBe(0)
  })
})

describe('estimateRequestOverhead', () => {
  it('counts the standing tail and the descriptions of the tools', () => {
    expect(estimateRequestOverhead('', [])).toBe(0)
    expect(estimateRequestOverhead('x'.repeat(400), [])).toBe(100)
    expect(estimateRequestOverhead('x'.repeat(400), [{ name: 'a', description: 'y'.repeat(400) }])).toBeGreaterThan(200)
  })
})
