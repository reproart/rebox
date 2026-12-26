// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createScorer } from './score'

const encoder = () => vi.fn((text: string) => new Float32Array(text.startsWith('soup') ? [1, 0] : [0, 1]))

describe('scoring texts against a query', () => {
  it('gives the closeness of each, and embeds a text only once', async () => {
    const encode = encoder()
    const score = createScorer()
    expect(await score(encode, 'soup', ['soup of the day', 'a car'])).toEqual([1, 0])
    encode.mockClear()
    expect(await score(encode, 'car', ['soup of the day', 'a car'])).toEqual([0, 1])
    expect(encode).toHaveBeenCalledTimes(1) // the query alone
  })

  it('forgets the oldest when there are too many', async () => {
    const encode = encoder()
    const score = createScorer(2)
    await score(encode, 'q', ['one', 'two', 'three'])
    encode.mockClear()
    await score(encode, 'q', ['three', 'one'])
    expect(encode.mock.calls.map((c) => c[0])).toEqual(['q', 'one'])
  })
})
