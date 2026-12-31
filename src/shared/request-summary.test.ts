import { describe, expect, it } from 'vitest'
import { cleanToolCalls, toolHistoryFor } from './context/tool-history'
import { requestAsText, type SummarizeRequestInput, summarizeRequest } from './request-summary'
import type { Message, MessageToolCallPart } from './types'

const PROVIDER = 'openai'
const user = (id: string, over: Partial<Message> = {}): Message => ({
  id,
  role: 'user',
  contentParts: [{ type: 'text', text: id }],
  ...over,
})
const call = (id: string, over: Partial<MessageToolCallPart> = {}): MessageToolCallPart => ({
  type: 'tool-call',
  state: 'result',
  toolCallId: id,
  toolName: 'read_file',
  args: {},
  result: 'short',
  ...over,
})
const answer = (id: string, parts: MessageToolCallPart[] = [], over: Partial<Message> = {}): Message => ({
  id,
  role: 'assistant',
  aiProvider: PROVIDER,
  contentParts: [...parts, { type: 'text', text: id }],
  ...over,
})
const toolHistory = toolHistoryFor({ provider: PROVIDER })
const summarize = (chapter: Message[], over: Partial<SummarizeRequestInput> = {}) =>
  summarizeRequest({
    chapter,
    context: cleanToolCalls(chapter, toolHistory.keepToolCallRounds, toolHistory.oldToolCalls),
    toolHistory,
    readsFiles: true,
    recall: [],
    toolCount: 3,
    webSearch: false,
    tokens: { text: 100, standing: 2000, once: 0 },
    ...over,
  })

describe('summarizeRequest', () => {
  it('counts what went and what did not, and does not call a failed answer left out', () => {
    const chapter = [user('u1'), answer('a1'), user('u2'), answer('failed', [], { error: 'x' }), user('u3')]
    const seen = summarize(chapter, { context: [chapter[2], chapter[4]] })
    expect(seen).toMatchObject({ messages: 2, leftOut: 2, tools: 3, webSearch: false })
    expect(seen.summarized).toBeUndefined()
  })

  it('knows a summary and the messages carried over from the chapter before', () => {
    const chapter = [user('u2')]
    const context = [user('old'), answer('s', [], { isSummary: true }), chapter[0]]
    expect(summarize(chapter, { context })).toMatchObject({ messages: 2, carried: 1, summarized: true, leftOut: 0 })
  })

  it('says how each attachment went', () => {
    const file = (name: string, lineCount: number, over = {}) => ({
      id: name,
      name,
      fileType: 'text',
      lineCount,
      ...over,
    })
    const files = [
      file('a.txt', 10),
      file('b.log', 5000),
      file('c.pdf', 90000, { ragMode: 'session-retrieval' as const }),
    ]
    expect(summarize([user('u', { files })]).files).toEqual([
      { name: 'a.txt', how: 'whole' },
      { name: 'b.log', how: 'beginning' },
      { name: 'c.pdf', how: 'search' },
    ])
    // a model that cannot read on gets the long one whole
    expect(summarize([user('u', { files })], { readsFiles: false }).files[1].how).toBe('whole')
  })

  it('counts the results that went as a note, and the calls that did not go', () => {
    const chapter = [
      user('u1'),
      answer('a1', [call('long', { result: 'x'.repeat(5000) }), call('write', { args: { text: 'y'.repeat(5000) } })]),
      ...[2, 3, 4].flatMap((n) => [user(`u${n}`), answer(`a${n}`)]),
      user('last'),
    ]
    expect(summarize(chapter)).toMatchObject({ shortenedResults: 1, leftOutCalls: 1 })
  })

  it('holds no text of the messages or files', () => {
    const secret = user('u', { contentParts: [{ type: 'text', text: 'the secret plan' }] })
    expect(JSON.stringify(summarize([secret]))).not.toContain('secret')
  })
})

describe('requestAsText', () => {
  it('is the request in order, with pictures named and not shown', () => {
    const text = requestAsText({
      tools: [{ name: 'calculate', description: 'Run JavaScript' }],
      messages: [
        { role: 'system', content: 'Be brief.' },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'look' },
            { type: 'image', image: 'AAAA'.repeat(1000), mediaType: 'image/png' },
          ],
        },
        { role: 'assistant', content: [{ type: 'tool-call', toolName: 'calculate', input: { code: '1+1' } }] },
        { role: 'tool', content: [{ type: 'tool-result', output: { type: 'json', value: { result: 2 } } }] },
      ],
    })
    expect(text).toContain('- calculate: Run JavaScript')
    expect(text.indexOf('Be brief.')).toBeLessThan(text.indexOf('look'))
    expect(text).toContain('[image: image/png]')
    expect(text).not.toContain('AAAA')
    expect(text).toContain('→ calculate(')
    expect(text).toContain('"result": 2')
  })
})
