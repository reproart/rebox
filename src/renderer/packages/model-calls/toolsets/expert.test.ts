import type { ModelInterface } from '@shared/models/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// the tests run in node: a minimal localStorage for the daily call count
const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => store.set(key, value),
  clear: () => store.clear(),
})

const settings: Record<string, unknown> = {}
const chat = vi.fn()
const approval = vi.fn()

vi.mock('@/adapters', () => ({
  createModel: vi.fn(() =>
    Promise.resolve({ modelId: 'expert', isSupportSystemMessage: () => true, chat } as unknown as ModelInterface)
  ),
}))
vi.mock('@shared/utils/model_settings', () => ({ getModelSettings: () => ({}) }))
vi.mock('@/packages/mcp/approval', () => ({ requestToolApproval: (...args: unknown[]) => approval(...args) }))
vi.mock('@/stores/settingsStore', () => ({
  settingsStore: { getState: () => ({ getSettings: () => settings }) },
}))

const { getExpertToolSet } = await import('./expert')

const chatModel = { isSupportToolUse: () => true } as unknown as ModelInterface

// biome-ignore lint/suspicious/noExplicitAny: calling the tool's execute directly
const run = (toolSet: any, question = 'Is 2+2=4?') => toolSet.tools.ask_expert.execute({ question }, {})

describe('ask_expert', () => {
  beforeEach(() => {
    localStorage.clear()
    for (const key of Object.keys(settings)) delete settings[key]
    Object.assign(settings, {
      expertModel: { provider: 'p', model: 'big-model' },
      providers: { p: { models: [{ modelId: 'big-model', nickname: 'Big' }] } },
    })
    chat.mockReset().mockResolvedValue({ contentParts: [{ type: 'text', text: '<think>hm</think>Yes.' }] })
    approval.mockReset()
  })

  it('is off without an expert model', () => {
    delete settings.expertModel
    expect(getExpertToolSet(chatModel)).toBeNull()
  })

  it('sends only the question, with high reasoning, and returns the answer', async () => {
    const toolSet = getExpertToolSet(chatModel)
    expect(await run(toolSet)).toEqual({ expert: 'Big', answer: 'Yes.' })
    const [messages, options] = chat.mock.calls[0]
    expect(messages).toHaveLength(2)
    expect(messages[1]).toEqual({ role: 'user', content: 'Is 2+2=4?' })
    expect(options.thinkingLevel).toBe('high')
  })

  it('limits calls per answer and per day', async () => {
    const toolSet = getExpertToolSet(chatModel)
    for (let i = 0; i < 3; i++) await run(toolSet)
    expect((await run(toolSet)).error).toMatch(/at most 3 times per answer/)

    settings.expert = { maxCallsPerDay: 4, confirm: false }
    await run(getExpertToolSet(chatModel))
    expect((await run(getExpertToolSet(chatModel))).error).toMatch(/daily limit/)
    expect(chat).toHaveBeenCalledTimes(4)
  })

  it('asks first when confirmation is on, and stops on a denial', async () => {
    settings.expert = { maxCallsPerDay: 20, confirm: true }
    approval.mockResolvedValue('deny')
    expect((await run(getExpertToolSet(chatModel))).error).toMatch(/did not allow/)
    expect(approval.mock.calls[0][0]).toMatchObject({ toolName: 'ask_expert', args: { question: 'Is 2+2=4?' } })
    expect(chat).not.toHaveBeenCalled()
  })
})
