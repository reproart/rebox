import { cutLongText, IN_TURN_MAX_CHARS, toolResultText } from '@shared/context/tool-history'
import type { Message } from '@shared/types'
import { type ToolSet, tool } from 'ai'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { addToolResultReading } from './tool-results'

const log = Array.from({ length: 5000 }, (_, i) => `line ${i + 1}: ${i === 4200 ? 'FAILED test_parse' : 'ok'}`).join(
  '\n'
)

// biome-ignore lint/suspicious/noExplicitAny: calling the tools directly
const call = (t: any, input: unknown) => t.execute(input, { toolCallId: 'x', messages: [] })
// biome-ignore lint/suspicious/noExplicitAny: calling toModelOutput directly
const modelOutput = (t: any, toolCallId: string, output: unknown) => t.toModelOutput({ toolCallId, input: {}, output })

function setup(history: Message[] = []) {
  const tools: ToolSet = {
    run_tests: tool({ description: 'run', inputSchema: z.object({}), execute: () => log }),
    mcp__files__read_file: tool({
      description: 'read',
      inputSchema: z.object({}),
      execute: () => ({ content: [{ type: 'text', text: 'small' }] }),
      toModelOutput: ({ output }) => ({
        type: 'content',
        value: (output as { content: { text: string }[] }).content.map((c) => ({
          type: 'text' as const,
          text: c.text,
        })),
      }),
    }),
  }
  return addToolResultReading(tools, history).tools
}

describe('large tool results', () => {
  it('cuts a huge result to its beginning and end, keeping small ones whole', () => {
    const tools = setup()
    const out = modelOutput(tools.run_tests, 'call-1', log)
    expect(log.length).toBeGreaterThan(IN_TURN_MAX_CHARS)
    expect(out.type).toBe('text')
    expect(out.value.length).toBeLessThan(IN_TURN_MAX_CHARS)
    expect(out.value).toMatch(/^line 1: ok/)
    expect(out.value).toMatch(/line 5000: ok$/)
    expect(out.value).toContain('read_tool_result(id: "call-1"')
    expect(modelOutput(tools.mcp__files__read_file, 'call-2', { content: [{ type: 'text', text: 'small' }] })).toEqual({
      type: 'content',
      value: [{ type: 'text', text: 'small' }],
    })
  })

  it('reads and searches the full result of this turn', async () => {
    const tools = setup()
    modelOutput(tools.run_tests, 'call-1', log)
    expect(await call(tools.read_tool_result, { id: 'call-1', query: 'failed' })).toBe(
      '4201: line 4201: FAILED test_parse'
    )
    const part = await call(tools.read_tool_result, { id: 'call-1', offset: 4199, limit: 3 })
    expect(part).toBe(
      'line 4199: ok\nline 4200: ok\nline 4201: FAILED test_parse\n\n[Lines 4199–4201 of 5000. Continue with offset: 4202.]'
    )
  })

  it('finds results of earlier turns in the chat, as the model saw them', async () => {
    const history: Message[] = [
      {
        id: 'a',
        role: 'assistant',
        contentParts: [
          {
            type: 'tool-call',
            state: 'result',
            toolCallId: 'old-1',
            toolName: 'mcp__files__read_file',
            args: {},
            result: { content: [{ type: 'text', text: 'alpha\nbeta' }], rebox_ui: { undo: { id: 'u' } } },
          },
        ],
      },
    ]
    const tools = setup(history)
    expect(await call(tools.read_tool_result, { id: 'old-1' })).toBe('alpha\nbeta\n\n[Lines 1–2 of 2.]')
    expect((await call(tools.read_tool_result, { id: 'nope' })).error).toMatch(/No tool result/)
  })

  it('turns results into the text the model sees', () => {
    expect(
      toolResultText({
        content: [
          { type: 'text', text: 'a' },
          { type: 'text', text: 'b' },
        ],
      })
    ).toBe('a\nb')
    expect(toolResultText({ rows: 2, rebox_ui: {} })).toBe('{\n  "rows": 2\n}')
    expect(cutLongText(log, 'z')).toContain('lines ')
  })
})

describe('a result with a long text in a field', () => {
  const page = Array.from({ length: 900 }, (_, i) => `Comment ${i + 1}: ${'words '.repeat(9)}`).join('\n\n')
  const result = { title: 'A page', originalLength: 150_000, nextOffset: 62_000, content: page }
  const reading = () =>
    addToolResultReading({ parse_link: tool({ inputSchema: z.object({}), execute: () => result }) }, []).tools

  it('is cut between its lines: the model gets its text, and what is said of it', () => {
    expect(page.length).toBeGreaterThan(IN_TURN_MAX_CHARS)
    const shown = modelOutput(reading().parse_link, 'c', result).value as string
    expect(shown).toMatch(/^title: "A page"\noriginalLength: 150000\nnextOffset: 62000\n\ncontent:\nComment 1: words/)
    expect(shown).toContain('Comment 900:')
    expect(shown.length).toBeGreaterThan(20_000)
  })

  it('is searched by its lines, in this turn and in a later one', async () => {
    const tools = reading()
    modelOutput(tools.parse_link, 'c', result)
    const hit = await call(tools.read_tool_result, { id: 'c', query: 'comment 457:' })
    expect(hit).toMatch(/^\d+: Comment 457: words/)
    const history = [
      {
        id: 'm',
        role: 'assistant',
        contentParts: [
          { type: 'tool-call', state: 'result', toolCallId: 'c', toolName: 'parse_link', args: {}, result },
        ],
      },
    ] as unknown as Message[]
    const later = addToolResultReading({}, history).tools
    expect(await call(later.read_tool_result, { id: 'c', query: 'comment 457:' })).toBe(hit)
  })

  it('shows the place in a long line, not its beginning', async () => {
    const line = `${'a'.repeat(5000)} needle ${'b'.repeat(5000)}`
    const tools = addToolResultReading({ get: tool({ inputSchema: z.object({}), execute: () => line }) }, [
      {
        id: 'm',
        role: 'assistant',
        contentParts: [
          { type: 'tool-call', state: 'result', toolCallId: 'l', toolName: 'get', args: {}, result: line },
        ],
      },
    ] as unknown as Message[]).tools
    const hit = (await call(tools.read_tool_result, { id: 'l', query: 'needle' })) as string
    expect(hit).toContain('needle')
    expect(hit.length).toBeLessThan(320)
  })
})

describe('a result on one long line', () => {
  const items = Array.from({ length: 30_000 }, (_, i) => ({ id: i, name: `item ${i}`, note: 'заметка 😀' }))
  const json = JSON.stringify(items)
  const tools = () => {
    const made = addToolResultReading({ list: tool({ inputSchema: z.object({}), execute: () => json }) }, []).tools
    return { read_tool_result: made.read_tool_result, shown: modelOutput(made.list, 'c', json).value as string }
  }

  it('is never given whole: a piece at a time, and nothing is lost between them', async () => {
    const { read_tool_result } = tools()
    expect(json.length).toBeGreaterThan(1_500_000)
    let offset = 1
    let all = ''
    for (let n = 0; n < 200; n++) {
      const part = (await call(read_tool_result, { id: 'c', offset })) as string
      expect(part.length).toBeLessThan(21_000)
      const [text, foot] = part.split('\n\n[Lines ')
      expect(foot).toContain('given in pieces')
      all += text.replaceAll('\n', '')
      const next = /Continue with offset: (\d+)/.exec(foot)?.[1]
      if (!next) break
      offset = Number(next)
    }
    expect(all).toBe(json)
  })

  it('is shown in part with the number to go on from', async () => {
    const { shown, read_tool_result } = tools()
    expect(shown.length).toBeLessThan(IN_TURN_MAX_CHARS)
    const from = Number(/offset: (\d+)/.exec(shown)?.[1])
    const head = shown.split('\n\n[… lines')[0].replaceAll('\n', '')
    const next = (await call(read_tool_result, { id: 'c', offset: from, limit: 1 })) as string
    expect(json.startsWith(head + next.split('\n')[0])).toBe(true)
  })

  it('is searched, also where a piece ends in the middle of the words', async () => {
    const { read_tool_result } = tools()
    const hit = (await call(read_tool_result, { id: 'c', query: '"name":"item 29999"' })) as string
    expect(hit).toContain('item 29999')
    const line = `${'a'.repeat(1995)}needle here${'b'.repeat(3000)}`
    const one = addToolResultReading(
      { get: tool({ inputSchema: z.object({}), execute: () => line.repeat(9) }) },
      []
    ).tools
    modelOutput(one.get, 'l', line.repeat(9))
    expect(await call(one.read_tool_result, { id: 'l', query: 'needle here' })).toContain('needle here')
  })
})
