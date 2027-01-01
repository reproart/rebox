import { EPHEMERAL_RESULT_KEEP_CHARS, endedOnToolCalls, omittedToolResultNote } from '@shared/context/tool-history'
import type { Message } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/adapters', () => ({
  createModelDependencies: async () => ({ storage: { getImage: async () => '' } }),
}))

const { convertToModelMessages, REVERTED_NOTE } = await import('./message-utils')

const big = { content: 'x'.repeat(EPHEMERAL_RESULT_KEEP_CHARS + 500) }
const small = { files: ['a.txt'] }

function assistantWithTool(id: string, result: unknown, extra: Partial<Message> = {}, withText = true): Message {
  return {
    id,
    role: 'assistant',
    contentParts: [
      { type: 'tool-call', state: 'result', toolCallId: `${id}-tc`, toolName: 'read_file', args: {}, result },
      ...(withText ? [{ type: 'text' as const, text: 'The file says X.' }] : []),
    ],
    ...extra,
  }
}

const user = (id: string): Message => ({ id, role: 'user', contentParts: [{ type: 'text', text: 'q' }] })

function toolOutputs(out: Awaited<ReturnType<typeof convertToModelMessages>>) {
  return out
    .filter((m) => m.role === 'tool')
    .map((m) => (m.content as Array<{ output: { type: string; value: unknown } }>)[0].output)
}

describe('tool results in history', () => {
  it("sends everything by default ('all')", async () => {
    const out = await convertToModelMessages([user('u1'), assistantWithTool('a1', big), user('u2')], {
      modelSupportVision: true,
    })
    expect(toolOutputs(out)).toEqual([{ type: 'json', value: big }])
  })

  it("'current-turn' replaces large results from earlier turns, keeps small ones", async () => {
    const out = await convertToModelMessages(
      [user('u1'), assistantWithTool('a1', big), user('u2'), assistantWithTool('a2', small), user('u3')],
      { modelSupportVision: true, toolResults: 'current-turn' }
    )
    const chars = JSON.stringify(big).length
    expect(toolOutputs(out)).toEqual([
      { type: 'text', value: omittedToolResultNote('read_file', chars, 'a1-tc') },
      { type: 'json', value: small },
    ])
  })

  it('keeps a loaded skill in later turns however long: it is the instructions the model works by', async () => {
    const skill = assistantWithTool('a1', `# Skill: Report style\n\n${'rule\n'.repeat(600)}`)
    const loaded = {
      ...skill,
      contentParts: skill.contentParts.map((p) => (p.type === 'tool-call' ? { ...p, toolName: 'load_skill' } : p)),
    } as Message
    const out = await convertToModelMessages(
      [user('u1'), loaded, user('u2'), assistantWithTool('a2', small), user('u3')],
      {
        modelSupportVision: true,
        toolResults: 'current-turn',
      }
    )
    const first = toolOutputs(out)[0]
    expect(first.type).toBe('text')
    expect(String(first.value)).toContain('Report style')
  })

  it('keeps the map of a document in later turns however long: it is the memory of a long read', async () => {
    const map = assistantWithTool('a1', {
      exists: true,
      stale: false,
      map: `# Parts\n${'- a part: where it is\n'.repeat(300)}`,
    })
    const asMap = {
      ...map,
      contentParts: map.contentParts.map((p) => (p.type === 'tool-call' ? { ...p, toolName: 'doc_map_read' } : p)),
    } as Message
    const out = await convertToModelMessages(
      [user('u1'), asMap, user('u2'), assistantWithTool('a2', small), user('u3')],
      {
        modelSupportVision: true,
        toolResults: 'current-turn',
      }
    )
    expect(toolOutputs(out)[0].type).toBe('json')
    // a long result of an ordinary tool is still replaced
    const ordinary = await convertToModelMessages([user('u1'), assistantWithTool('a1', big), user('u2'), user('u3')], {
      modelSupportVision: true,
      toolResults: 'current-turn',
    })
    expect(toolOutputs(ordinary)[0].type).toBe('text')
  })

  it('keeps results of the newest reply when it stopped on tool calls (so "continue" works)', async () => {
    const stopped = assistantWithTool('a2', big, { finishReason: 'tool-calls' })
    const out = await convertToModelMessages(
      [user('u1'), assistantWithTool('a1', big), user('u2'), stopped, user('u3')],
      {
        modelSupportVision: true,
        toolResults: 'current-turn',
      }
    )
    const [first, second] = toolOutputs(out)
    expect(first.type).toBe('text')
    expect(second).toEqual({ type: 'json', value: big })
  })

  it('detects replies that ended on a tool call', () => {
    expect(endedOnToolCalls(assistantWithTool('a', small, { finishReason: 'tool-calls' }))).toBe(true)
    expect(endedOnToolCalls(assistantWithTool('a', small, {}, false))).toBe(true)
    expect(endedOnToolCalls(assistantWithTool('a', small))).toBe(false)
    expect(endedOnToolCalls(user('u'))).toBe(false)
  })
})

describe('reverted file changes', () => {
  it('tells the model that the user reverted a change', async () => {
    const out = await convertToModelMessages([user('u1'), assistantWithTool('a1', small), user('u2')], {
      modelSupportVision: true,
      revertedToolCalls: new Set(['a1-tc']),
    })
    expect(toolOutputs(out)).toEqual([{ type: 'text', value: `${JSON.stringify(small)}\n\n${REVERTED_NOTE}` }])
  })
})

describe('the second pass card in history', () => {
  it('is not sent to a model: the final answer stands alone', async () => {
    const reply: Message = {
      id: 'a1',
      role: 'assistant',
      contentParts: [
        {
          type: 'tool-call',
          state: 'result',
          toolCallId: 'sp',
          toolName: 'second_pass',
          args: {},
          result: { report: 'REPORT', rebox_ui: { draft: 'DRAFT' } },
        },
        { type: 'text', text: 'Final answer.' },
      ],
    }
    const out = await convertToModelMessages([user('u1'), reply, user('u2')], { modelSupportVision: true })
    const sent = JSON.stringify(out)
    expect(sent).toContain('Final answer.')
    expect(sent).not.toContain('REPORT')
    expect(sent).not.toContain('DRAFT')
    expect(out.some((m) => m.role === 'tool')).toBe(false)
  })

  it('sends a call in the form of call_tool when the descriptions come on request, and its result under that name', async () => {
    const message = {
      id: 'a',
      role: 'assistant',
      contentParts: [
        {
          type: 'tool-call',
          state: 'result',
          toolCallId: 'c',
          toolName: 'web_search',
          args: { query: 'q' },
          result: 'found',
        },
        {
          type: 'tool-call',
          state: 'result',
          toolCallId: 'd',
          toolName: 'calculate',
          args: { code: '1' },
          result: '1',
        },
      ],
    } as unknown as Message
    const sent = await convertToModelMessages([message], { modelSupportVision: false, toolsOnDemand: true })
    expect(sent).toMatchObject([
      { content: [{ toolName: 'call_tool', input: { name: 'web_search', arguments: { query: 'q' } } }] },
      { content: [{ toolName: 'call_tool', output: { type: 'text', value: 'found' } }] },
      { content: [{ toolName: 'calculate', input: { code: '1' } }] },
      { content: [{ toolName: 'calculate' }] },
    ])
  })

  it('gives a result later in the form it had in its own turn', async () => {
    const later = async (toolName: string, result: unknown) => {
      const message = {
        id: 'a',
        role: 'assistant',
        contentParts: [{ type: 'tool-call', state: 'result', toolCallId: 'c', toolName, args: {}, result }],
      } as unknown as Message
      return toolOutputs(await convertToModelMessages([message], { modelSupportVision: false }))[0]
    }
    expect(await later('delegate_task', { report: 'done' })).toEqual({ type: 'text', value: 'done' })
    expect(await later('delegate_task', { error: 'no' })).toEqual({ type: 'error-text', value: 'no' })
    expect(await later('mcp__x__y', { isError: true, content: [{ type: 'text', text: 'no' }] })).toEqual({
      type: 'content',
      value: [{ type: 'text', text: 'no' }],
    })
    // a tool of the app that happens to have a content of its own
    expect(await later('artifact_read', { content: ['a'] })).toEqual({ type: 'json', value: { content: ['a'] } })
  })
})
