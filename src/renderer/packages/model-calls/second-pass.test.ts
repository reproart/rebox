import type { ModelInterface } from '@shared/models/types'
import { isSecondPassPart, SECOND_PASS_TOOL } from '@shared/second-pass'
import type { Message } from '@shared/types'
import type { ToolSet } from 'ai'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/adapters', () => ({ createModel: vi.fn() }))
vi.mock('@/stores/settingsStore', () => ({
  settingsStore: { getState: () => ({ getSettings: () => ({ agentModel: { provider: 'x', model: 'other' } }) }) },
}))
vi.mock('@/storage', () => ({ default: { getItem: async () => [] }, StorageKey: { MyCopilots: 'myCopilots' } }))

const { buildFollowUp, buildReviewInput, reviewerTools, runSecondPass, splitDraft } = await import('./second-pass')

const msg = (id: string, role: Message['role'], text: string, extra: Partial<Message> = {}): Message => ({
  id,
  role,
  contentParts: [{ type: 'text', text }],
  ...extra,
})

describe('splitDraft', () => {
  it('takes the text after the last tool call as the answer', () => {
    const parts = [
      { type: 'text' as const, text: 'Let me check.' },
      { type: 'tool-call' as const, state: 'result' as const, toolCallId: 't', toolName: 'web_search', args: {} },
      { type: 'reasoning' as const, text: 'thinking' },
      { type: 'text' as const, text: 'The answer is 42.' },
    ]
    expect(splitDraft(parts)).toEqual({ text: 'The answer is 42.', indexes: [3] })
  })

  it('drops <think> blocks and finds nothing when the reply has no text', () => {
    expect(splitDraft([{ type: 'text', text: '<think>hmm</think>Final.' }]).text).toBe('Final.')
    expect(splitDraft([{ type: 'tool-call', state: 'call', toolCallId: 't', toolName: 'x', args: {} }]).text).toBe('')
  })
})

describe('buildReviewInput', () => {
  const history = [
    msg('s', 'system', 'be helpful'),
    msg('a', 'user', 'earlier question about taxes'),
    msg('b', 'assistant', 'earlier answer about taxes'),
    msg('c', 'user', 'How much is the VAT in Germany?', {
      files: [{ id: 'f', name: 'prices.csv', fileType: 'text/csv' }],
    }),
  ]

  it('gives the request, the conversation before it, the attachments and the draft', () => {
    const { task, context } = buildReviewInput(history, 'It is 19%.')
    expect(task).toContain('Check the draft')
    expect(context).toContain('<user_request>\nHow much is the VAT in Germany?\n</user_request>')
    expect(context).toContain('user: earlier question about taxes')
    expect(context).toContain('file: prices.csv')
    expect(context).toContain('<draft_answer>\nIt is 19%.\n</draft_answer>')
    expect(context).not.toContain('be helpful')
  })

  it('works for a first message and clips a huge draft', () => {
    const { context } = buildReviewInput([msg('c', 'user', 'Hi')], 'x'.repeat(100_000))
    expect(context).not.toContain('<earlier_conversation>')
    expect(context.length).toBeLessThan(70_000)
  })
})

describe('buildFollowUp', () => {
  it('asks for a standalone answer that applies only evidenced corrections', () => {
    const text = buildFollowUp('Checked: price is wrong (source: page)')
    expect(text).toContain('<review_report>')
    expect(text).toContain('Checked: price is wrong')
    expect(text).toMatch(/no evidence/)
    expect(text).toMatch(/stand on its own/)
  })
})

describe('reviewer', () => {
  it('has no agent tool', () => {
    const tools = { read_file: {}, delegate_task: {}, web_search: {} } as unknown as ToolSet
    expect(Object.keys(reviewerTools(tools)).sort()).toEqual(['read_file', 'web_search'])
  })

  function fake(toolUse: boolean, answer = 'Checked: all confirmed.') {
    const calls: { messages: unknown; options: Record<string, unknown> }[] = []
    const model = {
      name: 'fake',
      modelId: 'chat-model',
      isSupportToolUse: () => toolUse,
      isSupportSystemMessage: () => true,
      isSupportVision: () => false,
      chat: vi.fn(),
      chatStream: function* (messages: unknown, options: Record<string, unknown>) {
        calls.push({ messages, options })
        yield { type: 'text-delta', text: answer }
      },
      paint: vi.fn(),
    } as unknown as ModelInterface
    return { model, calls }
  }

  async function last<T>(gen: AsyncGenerator<T>) {
    let v: T | undefined
    for await (const x of gen) v = x
    return v
  }

  it('runs on the chat model, not the Agent Model of the settings, and returns a report', async () => {
    const { model, calls } = fake(true)
    const tools = { web_search: {} } as unknown as ToolSet
    const result = await last(runSecondPass(model, tools, 'TOOLS', [msg('c', 'user', 'Q?')], 'draft'))
    expect(result?.report).toBe('Checked: all confirmed.')
    const system = JSON.stringify(calls[0].messages)
    expect(system).toContain('fresh reviewer')
    expect(system).toContain('<draft_answer>')
    expect(Object.keys(calls[0].options.tools as object)).toEqual(['web_search'])
  })

  it('still works for a model without tool use, and with no tools at all', async () => {
    const noToolModel = fake(false)
    expect((await last(runSecondPass(noToolModel.model, {}, '', [msg('c', 'user', 'Q?')], 'd')))?.report).toBeTruthy()
    expect(noToolModel.calls[0].options.tools).toBeUndefined()
    const noTools = fake(true)
    await last(runSecondPass(noTools.model, {}, '', [msg('c', 'user', 'Q?')], 'd'))
    expect(noTools.calls[0].options.tools).toBeUndefined()
  })
})

describe('the check card', () => {
  it('is recognised by its tool name', () => {
    expect(isSecondPassPart({ type: 'tool-call', toolName: SECOND_PASS_TOOL })).toBe(true)
    expect(isSecondPassPart({ type: 'tool-call', toolName: 'web_search' })).toBe(false)
    expect(isSecondPassPart({ type: 'text' })).toBe(false)
  })
})
