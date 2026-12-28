import { describe, expect, it } from 'vitest'
import {
  effectiveThinkingLevel,
  effortAfterRejection,
  mergeProviderOptions,
  templateKwargsRejected,
  thinkingLevelsFor,
  thinkingProviderOptions,
  withoutTemplateKwargs,
} from './thinking'

describe('thinkingProviderOptions', () => {
  it('auto and undefined send nothing', () => {
    expect(thinkingProviderOptions('auto', { kind: 'openai' })).toBeUndefined()
    expect(thinkingProviderOptions(undefined, { kind: 'anthropic' })).toBeUndefined()
  })

  it('OpenAI: effort, and "off" as the lowest effort every reasoning model accepts', () => {
    expect(thinkingProviderOptions('high', { kind: 'openai' })).toEqual({ openai: { reasoningEffort: 'high' } })
    expect(thinkingProviderOptions('off', { kind: 'openai' })).toEqual({ openai: { reasoningEffort: 'low' } })
  })

  it('Claude: budget or disabled', () => {
    expect(thinkingProviderOptions('medium', { kind: 'anthropic' })).toEqual({
      anthropic: { thinking: { type: 'enabled', budgetTokens: 8192 } },
    })
    expect(thinkingProviderOptions('off', { kind: 'anthropic' })).toEqual({
      anthropic: { thinking: { type: 'disabled' } },
    })
  })

  it('Gemini: budget for 2.5, nearest supported level for 3', () => {
    expect(thinkingProviderOptions('low', { kind: 'google', modelId: 'gemini-2.5-flash' })).toEqual({
      google: { thinkingConfig: { thinkingBudget: 2048, includeThoughts: true } },
    })
    expect(thinkingProviderOptions('off', { kind: 'google', modelId: 'gemini-2.5-flash' })).toEqual({
      google: { thinkingConfig: { thinkingBudget: 0, includeThoughts: false } },
    })
    // Pro has no "minimal": off becomes its lowest level
    expect(thinkingProviderOptions('off', { kind: 'google', modelId: 'gemini-3-pro-preview' })).toEqual({
      google: { thinkingConfig: { thinkingLevel: 'low', includeThoughts: false } },
    })
    expect(thinkingProviderOptions('off', { kind: 'google', modelId: 'gemini-3-flash' })).toMatchObject({
      google: { thinkingConfig: { thinkingLevel: 'minimal' } },
    })
    expect(thinkingProviderOptions('high', { kind: 'google', modelId: 'gemma-3' })).toBeUndefined()
  })

  it('OpenRouter, DeepSeek', () => {
    expect(thinkingProviderOptions('low', { kind: 'openrouter' })).toEqual({
      openrouter: { reasoning: { effort: 'low' } },
    })
    expect(thinkingProviderOptions('off', { kind: 'openrouter' })).toEqual({
      openrouter: { reasoning: { enabled: false } },
    })
    expect(thinkingProviderOptions('off', { kind: 'deepseek' })).toEqual({
      deepseek: { thinking: { type: 'disabled' } },
    })
  })

  it('OpenAI-compatible servers: reasoning_effort, plus enable_thinking where chat templates understand it', () => {
    const family = { kind: 'openai-compatible', key: 'Custom OpenAI', templateKwargs: true } as const
    expect(thinkingProviderOptions('high', family)).toEqual({
      'Custom OpenAI': { reasoningEffort: 'high', chat_template_kwargs: { enable_thinking: true } },
    })
    expect(thinkingProviderOptions('off', family)).toEqual({
      'Custom OpenAI': { chat_template_kwargs: { enable_thinking: false } },
    })
    expect(
      thinkingProviderOptions('off', { kind: 'openai-compatible', key: 'Groq', templateKwargs: false })
    ).toBeUndefined()
  })
})

describe('mergeProviderOptions', () => {
  it('overrides keys per provider and keeps the rest', () => {
    expect(
      mergeProviderOptions(
        { google: { safetySettings: [], thinkingConfig: { thinkingBudget: 100 } }, other: { a: 1 } },
        { google: { thinkingConfig: { thinkingBudget: 0 } } }
      )
    ).toEqual({ google: { safetySettings: [], thinkingConfig: { thinkingBudget: 0 } }, other: { a: 1 } })
    expect(mergeProviderOptions(undefined, undefined)).toBeUndefined()
  })
})

describe('effortAfterRejection', () => {
  const vllm = 'Unexpected reasoning effort high. Supported types are xhigh (default), medium, and low.'

  it('picks the nearest level the server names, the stronger one on a tie', () => {
    expect(effortAfterRejection(vllm, 'high')).toBe('xhigh')
    expect(
      effortAfterRejection('Invalid reasoning_effort "minimal". Expected one of: low, medium, high', 'minimal')
    ).toBe('low')
  })

  it('drops the parameter when no accepted value is named, ignores other errors', () => {
    expect(effortAfterRejection('reasoning_effort is not supported by this model', 'low')).toBeNull()
    expect(effortAfterRejection('context length exceeded', 'low')).toBeUndefined()
  })
})

describe('DeepSeek scale: off, low, high, max', () => {
  const family = { kind: 'deepseek' } as const
  it('sends the effort with thinking on, and only "disabled" with it off', () => {
    expect(thinkingProviderOptions('low', family)).toEqual({
      deepseek: { thinking: { type: 'enabled' }, reasoningEffort: 'low' },
    })
    expect(thinkingProviderOptions('high', family)).toEqual({
      deepseek: { thinking: { type: 'enabled' }, reasoningEffort: 'high' },
    })
    expect(thinkingProviderOptions('max', family)).toEqual({
      deepseek: { thinking: { type: 'enabled' }, reasoningEffort: 'max' },
    })
    // the server reads medium as high: that is what is sent
    expect(thinkingProviderOptions('medium', family)).toEqual({
      deepseek: { thinking: { type: 'enabled' }, reasoningEffort: 'high' },
    })
    expect(thinkingProviderOptions('off', family)).toEqual({ deepseek: { thinking: { type: 'disabled' } } })
  })

  it('"max" is the highest level for every other API', () => {
    expect(thinkingProviderOptions('max', { kind: 'openai' })).toEqual({ openai: { reasoningEffort: 'high' } })
    expect(thinkingProviderOptions('max', { kind: 'anthropic' })).toEqual({
      anthropic: { thinking: { type: 'enabled', budgetTokens: 24576 } },
    })
    expect(thinkingProviderOptions('max', { kind: 'openrouter' })).toEqual({
      openrouter: { reasoning: { effort: 'high' } },
    })
  })

  it('the menu offers off, low, high, max for DeepSeek and the usual four for the rest', () => {
    expect(thinkingLevelsFor('deepseek')).toEqual(['auto', 'off', 'low', 'high', 'max'])
    expect(thinkingLevelsFor('openai')).toEqual(['auto', 'off', 'low', 'medium', 'high'])
    expect(thinkingLevelsFor(undefined)).toEqual(['auto', 'off', 'low', 'medium', 'high'])
  })

  it('shows what the API will do with a stored level', () => {
    expect(effectiveThinkingLevel('medium', 'deepseek')).toBe('high')
    expect(effectiveThinkingLevel('max', 'deepseek')).toBe('max')
    expect(effectiveThinkingLevel('max', 'openai')).toBe('high')
    expect(effectiveThinkingLevel('medium', 'openai')).toBe('medium')
    expect(effectiveThinkingLevel('auto', 'deepseek')).toBe('auto')
  })
})

describe('templateKwargsRejected / withoutTemplateKwargs', () => {
  it("recognises vLLM's Mistral-tokenizer refusal, not other errors", () => {
    expect(
      templateKwargsRejected('chat_template is not supported for Mistral tokenizers. (parameter=chat_template)')
    ).toBe(true)
    expect(templateKwargsRejected('Unexpected reasoning effort high. Supported types are low.')).toBe(false)
    expect(templateKwargsRejected('chat_template_kwargs: field required')).toBe(false)
  })

  it('drops the kwargs; "off" becomes the lowest effort; unchanged options stay the same object', () => {
    const off = { custom: { chat_template_kwargs: { enable_thinking: false } } }
    expect(withoutTemplateKwargs(off)).toEqual({ custom: { reasoningEffort: 'low' } })
    const on = { custom: { reasoningEffort: 'high', chat_template_kwargs: { enable_thinking: true } } }
    expect(withoutTemplateKwargs(on)).toEqual({ custom: { reasoningEffort: 'high' } })
    const none = { custom: { reasoningEffort: 'high' } }
    expect(withoutTemplateKwargs(none)).toBe(none)
  })
})
