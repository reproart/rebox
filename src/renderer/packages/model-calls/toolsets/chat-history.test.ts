import { type ChapterHistory, wholeHistory } from '@shared/chat-history'
import type { Message } from '@shared/types'
import { describe, expect, it } from 'vitest'
import { getChatMemoryToolSet } from './chat-history'

const msg = (id: string, role: Message['role'], text: string): Message => ({
  id,
  role,
  contentParts: [{ type: 'text', text }],
})

const earlier: ChapterHistory = {
  number: 1,
  name: 'Flights',
  date: '2026-05-01',
  history: wholeHistory([msg('f1', 'user', 'flight to Lisbon, gate B7'), msg('f2', 'assistant', 'TAP 1234')]),
}

// biome-ignore lint/suspicious/noExplicitAny: the tool's execute signature is generic
const run = (tool: any, input: unknown) => tool.execute(input, { toolCallId: 't', messages: [] })

describe('chat memory over chapters', () => {
  it('gives the tools when only other chapters are outside the context, and says where the model is', () => {
    const { tools, description } = getChatMemoryToolSet({
      hidden: null,
      scope: 'chat',
      chapters: [earlier],
      currentChapter: 2,
    })
    expect(Object.keys(tools).sort()).toEqual(['read_chat_history', 'search_chat_history'])
    expect(description).toContain('chapter 1 "Flights", 2026-05-01')
    expect(description).toContain('you are in chapter 2')
  })

  it('finds a message in an earlier chapter and reads it by chapter and number', async () => {
    const { tools } = getChatMemoryToolSet({ hidden: null, scope: 'chat', chapters: [earlier], currentChapter: 2 })
    const found = await run(tools.search_chat_history, { query: 'gate B7' })
    expect(found.results[0]).toMatchObject({ chapter: 1, chapterName: 'Flights', n: 1 })
    expect(await run(tools.read_chat_history, { chapter: 1, from: 1, to: 2 })).toContain('gate B7')
    expect(await run(tools.read_chat_history, { chapter: 5, from: 1 })).toContain('No such chapter')
    // the current chapter has nothing outside the context here
    expect(await run(tools.read_chat_history, { from: 1 })).toContain('Nothing of this chapter')
  })

  it('stays as before in a chat with one chapter: no tools when nothing is hidden, no chapters in the hits', async () => {
    expect(Object.keys(getChatMemoryToolSet({ hidden: null, scope: 'chat' }).tools)).toEqual([])
    const hidden = wholeHistory([msg('a', 'user', 'invoice 42'), msg('b', 'assistant', 'ok')])
    const { tools } = getChatMemoryToolSet({ hidden, scope: 'chat' })
    expect((await run(tools.search_chat_history, { query: 'invoice' })).results[0]).not.toHaveProperty('chapter')
  })
})

describe('the schema of the memory tools does not change with the chat', () => {
  // the tools go in front of the messages of a request: a text in them that changes breaks the prompt cache
  it('has the same descriptions however much is hidden and however many chapters there are', () => {
    const describeTools = (hiddenLast: number, chapters: ChapterHistory[]) => {
      const hidden = wholeHistory(
        Array.from({ length: hiddenLast }, (_, i) => msg(`m${i}`, i % 2 ? 'assistant' : 'user', `message ${i}`))
      )
      const { tools } = getChatMemoryToolSet({
        hidden,
        scope: 'chat',
        chapters,
        currentChapter: chapters.length ? 2 : undefined,
      })
      // biome-ignore lint/suspicious/noExplicitAny: reading the description of a tool
      return Object.fromEntries(Object.entries(tools).map(([name, t]) => [name, (t as any).description]))
    }
    expect(describeTools(4, [])).toEqual(describeTools(40, []))
    expect(describeTools(4, [])).toEqual(describeTools(4, [earlier]))
  })
})
