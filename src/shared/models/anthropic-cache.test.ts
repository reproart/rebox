import type { ModelMessage } from 'ai'
import { describe, expect, it } from 'vitest'
import { TAIL_MARKER } from '../request-parts'
import { addAnthropicCacheControl, markLastMessage } from './anthropic-cache'

const cacheControl = { type: 'ephemeral' as const }

function hasCacheControl(msg: ModelMessage): boolean {
  return (msg.providerOptions?.anthropic as Record<string, unknown> | undefined)?.cacheControl != null
}

describe('addAnthropicCacheControl', () => {
  it('returns empty array unchanged', () => {
    expect(addAnthropicCacheControl([])).toEqual([])
  })

  it('adds cache control to single user message', () => {
    const messages: ModelMessage[] = [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }]
    const result = addAnthropicCacheControl(messages)
    expect(result).toHaveLength(1)
    expect(hasCacheControl(result[0])).toBe(true)
  })

  it('adds cache control to system message and last message', () => {
    const messages: ModelMessage[] = [
      { role: 'system', content: 'you are helpful' },
      { role: 'user', content: [{ type: 'text', text: 'hello' }] },
    ]
    const result = addAnthropicCacheControl(messages)
    expect(hasCacheControl(result[0])).toBe(true) // system
    expect(hasCacheControl(result[1])).toBe(true) // last message
  })

  it('places 3 breakpoints in multi-turn conversation', () => {
    const messages: ModelMessage[] = [
      { role: 'system', content: 'you are helpful' },
      { role: 'user', content: [{ type: 'text', text: 'first' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'response1' }] },
      { role: 'user', content: [{ type: 'text', text: 'second' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'response2' }] },
      { role: 'user', content: [{ type: 'text', text: 'third' }] },
    ]
    const result = addAnthropicCacheControl(messages)

    expect(hasCacheControl(result[0])).toBe(true) // system
    expect(hasCacheControl(result[1])).toBe(false) // first user - not second-to-last
    expect(hasCacheControl(result[2])).toBe(false) // assistant
    expect(hasCacheControl(result[3])).toBe(true) // second user (second-to-last)
    expect(hasCacheControl(result[4])).toBe(false) // assistant
    expect(hasCacheControl(result[5])).toBe(true) // third user (last)
  })

  it('handles conversation with tool messages between user messages', () => {
    const messages: ModelMessage[] = [
      { role: 'system', content: 'you are helpful' },
      { role: 'user', content: [{ type: 'text', text: 'first' }] },
      { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 't1', toolName: 'search', input: {} }] },
      {
        role: 'tool',
        content: [
          { type: 'tool-result', toolCallId: 't1', toolName: 'search', output: { type: 'text', value: 'found' } },
        ],
      },
      { role: 'assistant', content: [{ type: 'text', text: 'response1' }] },
      { role: 'user', content: [{ type: 'text', text: 'second' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'response2' }] },
      { role: 'user', content: [{ type: 'text', text: 'third' }] },
    ]
    const result = addAnthropicCacheControl(messages)

    expect(hasCacheControl(result[0])).toBe(true) // system
    expect(hasCacheControl(result[5])).toBe(true) // second-to-last user
    expect(hasCacheControl(result[7])).toBe(true) // last user
    // tool and assistant messages should NOT have cache control
    expect(hasCacheControl(result[2])).toBe(false)
    expect(hasCacheControl(result[3])).toBe(false)
    expect(hasCacheControl(result[4])).toBe(false)
  })

  it('does not mutate original messages', () => {
    const messages: ModelMessage[] = [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }]
    const result = addAnthropicCacheControl(messages)
    expect(messages[0].providerOptions).toBeUndefined()
    expect(hasCacheControl(result[0])).toBe(true)
  })

  it('preserves existing providerOptions', () => {
    const messages: ModelMessage[] = [
      {
        role: 'user',
        content: [{ type: 'text', text: 'hello' }],
        providerOptions: { anthropic: { thinking: { type: 'enabled', budgetTokens: 1000 } } },
      },
    ]
    const result = addAnthropicCacheControl(messages)
    const anthropic = result[0].providerOptions?.anthropic as Record<string, unknown>
    expect(anthropic.cacheControl).toEqual(cacheControl)
    expect(anthropic.thinking).toEqual({ type: 'enabled', budgetTokens: 1000 })
  })

  it('handles no system message with only one user message', () => {
    const messages: ModelMessage[] = [{ role: 'user', content: [{ type: 'text', text: 'only one' }] }]
    const result = addAnthropicCacheControl(messages)
    // Only 1 breakpoint (last message = only user message)
    expect(hasCacheControl(result[0])).toBe(true)
  })

  const tail = { type: 'text' as const, text: `${TAIL_MARKER}Current date and time: now` }
  const marks = (messages: ModelMessage[]) =>
    messages.flatMap((m, i) => [
      ...(hasCacheControl(m) ? [`${i}`] : []),
      ...(typeof m.content === 'string'
        ? []
        : m.content.flatMap((p, k) => (hasCacheControl(p as unknown as ModelMessage) ? [`${i}.${k}`] : []))),
    ])

  it('keeps nothing of the tail: it is another one in the next request', () => {
    const turn = (n: number): ModelMessage[] =>
      Array.from({ length: n }, (_, i): ModelMessage[] => [
        { role: 'user', content: [{ type: 'text', text: `question ${i}` }, ...(i === n - 1 ? [tail] : [])] },
        ...(i === n - 1 ? [] : [{ role: 'assistant' as const, content: `answer ${i}` }]),
      ]).flat()
    expect(marks(addAnthropicCacheControl(turn(1)))).toEqual(['0.0'])
    // the mark of the first turn is there to be read in the second
    expect(marks(addAnthropicCacheControl(turn(2)))).toEqual(['0', '2.0'])
    expect(marks(addAnthropicCacheControl(turn(3)))).toEqual(['2', '4.0'])
  })

  it('goes past a message that is nothing but the tail', () => {
    const messages: ModelMessage[] = [
      { role: 'user', content: [{ type: 'text', text: 'a' }] },
      { role: 'assistant', content: 'b' },
      { role: 'user', content: [tail] },
    ]
    expect(marks(addAnthropicCacheControl(messages))).toEqual(['0'])
  })

  it('marks the last of the system messages, and has the life that is asked for', () => {
    const messages: ModelMessage[] = [
      { role: 'system', content: 'who you are' },
      { role: 'system', content: 'the prompt' },
      { role: 'user', content: 'hello' },
    ]
    const result = addAnthropicCacheControl(messages, '1h')
    expect(marks(result)).toEqual(['1', '2'])
    expect(result[1].providerOptions).toEqual({ anthropic: { cacheControl: { type: 'ephemeral', ttl: '1h' } } })
  })

  it('has one mark left for the steps of an answer', () => {
    const messages: ModelMessage[] = [
      { role: 'system', content: 's' },
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
      { role: 'user', content: [{ type: 'text', text: 'c' }, tail] },
    ]
    const step: ModelMessage[] = [
      ...addAnthropicCacheControl(messages, '1h'),
      { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 't', toolName: 'x', input: {} }] },
      {
        role: 'tool',
        content: [{ type: 'tool-result', toolCallId: 't', toolName: 'x', output: { type: 'text', value: 'found' } }],
      },
    ]
    const sent = markLastMessage(step)
    expect(marks(sent)).toEqual(['0', '1', '3.0', '5'])
    // a shorter life may not stand before a longer one
    expect(sent[5].providerOptions).toEqual({ anthropic: { cacheControl: { type: 'ephemeral' } } })
    expect(markLastMessage([])).toEqual([])
  })
})
