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
    expect(first.type).toBe('json')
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
})
