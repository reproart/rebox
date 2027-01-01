import type { ModelInterface } from '@shared/models/types'
import { stripToolResultUi, TOOL_RESULT_UI_KEY } from '@shared/tool-result-ui'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/adapters', () => ({ createModel: vi.fn() }))
const state = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  copilots: [] as { id: string; name: string; prompt: string }[],
}))
vi.mock('@/stores/settingsStore', () => ({
  settingsStore: { getState: () => ({ getSettings: () => state.settings }) },
}))
vi.mock('@/storage', () => ({
  default: { getItem: async () => state.copilots },
  StorageKey: { MyCopilots: 'myCopilots' },
}))

const { describeArgs, getAgentToolSet, runAgent } = await import('./agent')

type Chunk = Record<string, unknown>

function fakeModel(chunks: Chunk[], chatText = 'report from the log', tools = true) {
  const chat = vi.fn(() => Promise.resolve({ contentParts: [{ type: 'text', text: chatText }] }))
  const model = {
    name: 'fake',
    modelId: 'fake-model',
    isSupportToolUse: () => tools,
    isSupportSystemMessage: () => true,
    isSupportVision: () => false,
    chat,
    chatStream: function* () {
      yield* chunks
    },
    paint: vi.fn(),
  } as unknown as ModelInterface
  return { model, chat }
}

async function collect<T>(gen: AsyncGenerator<T>) {
  const out: T[] = []
  for await (const v of gen) out.push(v)
  return out
}

describe('runAgent', () => {
  it('yields progress per step and ends with the text after the last tool call as the report', async () => {
    const { model } = fakeModel([
      { type: 'text-delta', text: 'Let me look.' },
      { type: 'tool-call', toolCallId: 'a', toolName: 'list_directory', input: { path: 'docs' } },
      { type: 'tool-result', toolCallId: 'a', toolName: 'list_directory', input: { path: 'docs' }, output: 'x.md' },
      { type: 'tool-call', toolCallId: 'b', toolName: 'read_file', input: { path: 'docs/x.md' } },
      { type: 'tool-error', toolCallId: 'b', toolName: 'read_file', input: { path: 'docs/x.md' }, error: 'denied' },
      { type: 'text-delta', text: 'Found x.md; ' },
      { type: 'text-delta', text: 'could not read it.' },
    ])
    const out = await collect(runAgent(model, {}, '', { task: 'look in docs' }))
    const last = out.at(-1)
    expect(last?.report).toBe('Found x.md; could not read it.')
    const ui = last?.[TOOL_RESULT_UI_KEY]
    expect(ui?.status).toBe('done')
    expect(ui?.model).toBe('fake-model')
    expect(ui?.steps).toEqual([
      { tool: 'list_directory', detail: 'docs', state: 'ok' },
      { tool: 'read_file', detail: 'docs/x.md', state: 'error' },
    ])
    // progress was reported while running, with the step still running
    expect(out.some((r) => r[TOOL_RESULT_UI_KEY].steps[0]?.state === 'running')).toBe(true)
    // the model never gets the step log
    expect(stripToolResultUi(last)).toEqual({ report: 'Found x.md; could not read it.' })
  })

  it('puts the context before the task, so that agents given the same context start with the same text', async () => {
    const seen: { role: string; content: string }[][] = []
    const model = {
      name: 'fake',
      modelId: 'fake-model',
      isSupportToolUse: () => true,
      isSupportSystemMessage: () => true,
      isSupportVision: () => false,
      chat: vi.fn(),
      chatStream: function* (messages: { role: string; content: string }[]) {
        seen.push(messages)
        yield { type: 'text-delta', text: 'ok' }
      },
      paint: vi.fn(),
    } as unknown as ModelInterface
    await collect(runAgent(model, {}, '', { task: 'summarise part 1', context: 'The document: ...' }))
    await collect(runAgent(model, {}, '', { task: 'summarise part 2', context: 'The document: ...' }))
    const [a, b] = seen.map((m) => m[1].content)
    expect(a.startsWith('<context>\nThe document: ...\n</context>')).toBe(true)
    // the date stands after all else: in the system prompt it would end the cache of every agent once a day
    expect(a).toMatch(/summarise part 1\n\nCurrent date: \w+, \d{4}-\d\d-\d\d$/)
    expect(seen[0][0].content).not.toContain('Current date')
    // the same start for both: what differs (the task) comes last
    expect(a.slice(0, a.indexOf('summarise'))).toBe(b.slice(0, b.indexOf('summarise')))
    const plain = fakeModel([{ type: 'text-delta', text: 'ok' }])
    expect((await collect(runAgent(plain.model, {}, '', { task: 'only a task' }))).length).toBeGreaterThan(0)
  })

  it('writes a report from the log when the agent ran out of steps', async () => {
    const { model, chat } = fakeModel([
      { type: 'tool-call', toolCallId: 'a', toolName: 'search_files', input: { pattern: '*.csv' } },
      { type: 'tool-result', toolCallId: 'a', toolName: 'search_files', input: { pattern: '*.csv' }, output: 'a.csv' },
    ])
    const out = await collect(runAgent(model, {}, '', { task: 'find csv' }))
    expect(out.at(-1)?.report).toBe('report from the log')
    const prompt = JSON.stringify(chat.mock.calls[0])
    expect(prompt).toContain('search_files(*.csv) → a.csv')
  })

  it('fails clearly when the agent model cannot use tools or the stream breaks', async () => {
    const noTools = fakeModel([], '', false).model
    expect((await collect(runAgent(noTools, {}, '', { task: 't' }))).at(-1)?.error).toMatch(/cannot use tools/)

    const broken = {
      ...fakeModel([]).model,
      // fails before the first chunk
      chatStream: () => ({
        [Symbol.asyncIterator]() {
          return { next: () => Promise.reject(new Error('connection reset')) }
        },
      }),
    } as unknown as ModelInterface
    const last = (await collect(runAgent(broken, {}, '', { task: 't' }))).at(-1)
    expect(last?.error).toBe('The agent failed: connection reset')
    expect(last?.[TOOL_RESULT_UI_KEY].status).toBe('error')
  })
})

describe('agent instructions from My Copilots', () => {
  async function systemPromptFor(settings: Record<string, unknown>) {
    state.settings = settings
    let system = ''
    const model = {
      name: 'fake',
      modelId: 'fake-model',
      isSupportToolUse: () => true,
      isSupportSystemMessage: () => true,
      isSupportVision: () => false,
      chat: vi.fn(),
      chatStream: function* (messages: { role: string; content: string }[]) {
        system = messages.find((m) => m.role === 'system')?.content ?? ''
        yield { type: 'text-delta', text: 'done' }
      },
      paint: vi.fn(),
    } as unknown as ModelInterface
    await collect(runAgent(model, {}, '', { task: 'x' }))
    state.settings = {}
    return system
  }

  it("adds the chosen copilot's prompt after the agent's own instructions", async () => {
    state.copilots = [{ id: 'c1', name: 'Reviewer', prompt: 'Report in Russian, as a table.' }]
    const system = await systemPromptFor({ agentCopilotId: 'c1' })
    expect(system).toContain('You are a worker agent.')
    expect(system).toMatch(/## Instructions from the user for this agent\nReport in Russian, as a table\.$/)
  })

  it('uses the default instructions when the copilot was deleted or none is chosen', async () => {
    state.copilots = []
    expect(await systemPromptFor({ agentCopilotId: 'gone' })).not.toContain('Instructions from the user')
    expect(await systemPromptFor({})).not.toContain('Instructions from the user')
  })
})

describe('getAgentToolSet', () => {
  it('is offered only with tools that bring in data', () => {
    const { model } = fakeModel([])
    expect(getAgentToolSet(model, {}, '')).toBeNull()
    expect(
      getAgentToolSet(model, { ask_expert: {} as never, calculate: {} as never, read_tool_result: {} as never }, '')
    ).toBeNull()
    expect(getAgentToolSet(model, { read_file: {} as never }, '')?.tools.delegate_task).toBeDefined()
  })

  it('describes arguments in one short line', () => {
    expect(describeArgs({ path: 'a/b.txt', offset: 10 })).toBe('a/b.txt · 10')
    expect(describeArgs({ code: 'line1\nline2' })).toBe('line1')
    expect(describeArgs({ path: '/tmp/claude-1000/very/long/folder/name/notes/meeting-01.md' })).toBe(
      '…/notes/meeting-01.md'
    )
    expect(describeArgs({ path: 'C:\\Users\\someone\\Documents\\project\\notes\\meeting-01.md' })).toBe(
      '…/notes/meeting-01.md'
    )
  })
})
