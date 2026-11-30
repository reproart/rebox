import { describe, expect, it } from 'vitest'
import { effortAfterRejection, mergeProviderOptions, thinkingProviderOptions } from './thinking'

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
