import { describe, expect, it } from 'vitest'
import type { Message, MessageToolCallPart } from '../types'
import { buildContext } from './builder'
import {
  cleanToolCalls,
  EPHEMERAL_RESULT_KEEP_CHARS,
  estimateToolCallTokens,
  hasLongToolResults,
  IN_TURN_MAX_CHARS,
  OLD_CALL_KEEP_ARGS_CHARS,
  resultStandIn,
  toolHistoryFor,
} from './tool-history'

const PROVIDER = 'openai'
const user = (id: string): Message => ({ id, role: 'user', contentParts: [{ type: 'text', text: `question ${id}` }] })
const call = (id: string, over: Partial<MessageToolCallPart> = {}): MessageToolCallPart => ({
  type: 'tool-call',
  state: 'result',
  toolCallId: id,
  toolName: 'read_file',
  args: { path: 'a.txt' },
  result: 'short',
  ...over,
})
const answer = (id: string, parts: MessageToolCallPart[] = [], over: Partial<Message> = {}): Message => ({
  id,
  role: 'assistant',
  aiProvider: PROVIDER,
  contentParts: [...parts, { type: 'text', text: `answer ${id}` }],
  ...over,
})
/** an answer with the calls, and `turns` plain exchanges after it */
const chat = (parts: MessageToolCallPart[], turns: number, over: Partial<Message> = {}): Message[] => [
  user('u0'),
  answer('a0', parts, over),
  ...Array.from({ length: turns }, (_, i) => [user(`u${i + 1}`), answer(`a${i + 1}`)]).flat(),
  user('last'),
]
const callsIn = (messages: Message[]) =>
  messages.flatMap((m) => m.contentParts.flatMap((p) => (p.type === 'tool-call' ? [p.toolCallId] : [])))

const long = 'x'.repeat(EPHEMERAL_RESULT_KEEP_CHARS + 1)
const turn = toolHistoryFor({ provider: PROVIDER })
const always = toolHistoryFor({ provider: PROVIDER, toolResultsInHistory: 'always' })

describe('tool calls of earlier turns', () => {
  it('stay in the context many turns later, so that their result can still be read by its id', async () => {
    const context = await buildContext(chat([call('tc', { result: long })], 10), {
      attachmentResolver: { read: async () => null },
      oldToolCalls: turn.oldToolCalls,
    })
    expect(callsIn(context)).toEqual(['tc'])
    const part = context[1].contentParts[0] as MessageToolCallPart
    expect(resultStandIn(part, turn.toolResults === 'current-turn')).toContain('read_tool_result(id: "tc")')
  })

  it('leave after the last rounds when their arguments are long: a whole file that was written', () => {
    const write = call('w', { toolName: 'write_file', args: { content: 'y'.repeat(OLD_CALL_KEEP_ARGS_CHARS) } })
    expect(callsIn(cleanToolCalls(chat([write, call('r')], 1), 2, turn.oldToolCalls))).toEqual(['w', 'r'])
    expect(callsIn(cleanToolCalls(chat([write, call('r')], 3), 2, turn.oldToolCalls))).toEqual(['r'])
    // ...unless the user wants everything kept
    expect(callsIn(cleanToolCalls(chat([write, call('r')], 3), 2, always.oldToolCalls))).toEqual(['w', 'r'])
  })

  it('keep an agent report, a loaded skill and a document map, however long the task or the text', () => {
    const kept = [
      call('agent', { toolName: 'delegate_task', args: { task: 'z'.repeat(5000) }, result: long }),
      call('skill', { toolName: 'load_skill', result: long }),
      call('map', { toolName: 'doc_map_read', result: long }),
    ]
    expect(callsIn(cleanToolCalls(chat(kept, 6), 2, turn.oldToolCalls))).toEqual(['agent', 'skill', 'map'])
    for (const part of kept) expect(resultStandIn(part, true)).toBeNull()
  })

  it('leave after the last rounds when another provider made them', () => {
    const other = (turns: number) => chat([call('tc')], turns, { aiProvider: 'mistral-ai' })
    expect(callsIn(cleanToolCalls(other(1), 2, turn.oldToolCalls))).toEqual(['tc'])
    expect(callsIn(cleanToolCalls(other(3), 2, turn.oldToolCalls))).toEqual([])
  })

  it('never go to a model without tools: what was found for it was in the newest message, for that one request', async () => {
    const none = toolHistoryFor({ provider: PROVIDER, modelUsesTools: false, toolResultsInHistory: 'always' })
    const found = chat([call('web_search_1', { toolName: 'web_search', result: { searchResults: [long] } })], 0)
    const context = await buildContext(found, {
      attachmentResolver: { read: async () => null },
      keepToolCallRounds: none.keepToolCallRounds,
      oldToolCalls: none.oldToolCalls,
    })
    expect(context.map((m) => m.contentParts)).toEqual([
      [{ type: 'text', text: 'question u0' }],
      [{ type: 'text', text: 'answer a0' }],
      [{ type: 'text', text: 'question last' }],
    ])
    expect(estimateToolCallTokens(context, none.toolResults)).toBe(0)
  })

  it('do not change the messages of the chat', () => {
    const messages = chat([call('w', { args: { content: long } })], 3)
    const before = structuredClone(messages)
    cleanToolCalls(messages, 2, turn.oldToolCalls)
    expect(messages).toEqual(before)
  })
})

describe('what stands for a saved result', () => {
  it('is the result itself when it is short, or when everything is kept', () => {
    expect(resultStandIn(call('tc'), true)).toBeNull()
    expect(resultStandIn(call('tc', { result: long }), false)).toBeNull()
  })

  it('is its beginning and end when it is very large, also when everything is kept', () => {
    const lines = Array.from({ length: IN_TURN_MAX_CHARS / 10 }, (_, i) => `line ${i} ok`).join('\n')
    const cut = resultStandIn(call('tc', { result: lines }), false)
    expect(cut).toContain('read_tool_result(id: "tc", offset:')
    expect((cut as string).length).toBeLessThan(IN_TURN_MAX_CHARS)
  })
})

describe('hasLongToolResults', () => {
  it('is true only when a later turn needs read_tool_result', () => {
    expect(hasLongToolResults(chat([call('tc')], 0))).toBe(false)
    expect(hasLongToolResults(chat([call('tc', { result: long })], 0))).toBe(true)
    expect(hasLongToolResults(chat([call('tc', { toolName: 'load_skill', result: long })], 0))).toBe(false)
  })
})

describe('estimateToolCallTokens', () => {
  it('counts the call with the note in place of a large result, and the result when it is sent', () => {
    const messages = chat([call('tc', { result: 'x'.repeat(40_000) })], 1)
    const asNote = estimateToolCallTokens(messages, 'current-turn')
    expect(asNote).toBeGreaterThan(20)
    expect(asNote).toBeLessThan(100)
    expect(estimateToolCallTokens(messages, 'all')).toBeGreaterThan(9_000)
  })

  it('counts the results of a reply that stopped on its calls: they are sent whole once more', () => {
    const stopped: Message = { ...answer('a0'), contentParts: [call('tc', { result: 'x'.repeat(8_000) })] }
    expect(estimateToolCallTokens([user('u0'), stopped, user('u1')], 'current-turn')).toBeGreaterThan(1_900)
  })

  it('counts nothing for text, a call without a result, or the card of the second pass', () => {
    expect(estimateToolCallTokens(chat([], 3), 'all')).toBe(0)
    expect(estimateToolCallTokens(chat([call('a', { state: 'call' })], 0), 'all')).toBe(0)
    expect(estimateToolCallTokens(chat([call('b', { toolName: 'second_pass', result: long })], 0), 'all')).toBe(0)
  })
})
