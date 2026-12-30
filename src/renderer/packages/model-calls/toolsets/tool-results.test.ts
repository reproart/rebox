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
