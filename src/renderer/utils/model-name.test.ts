import { describe, expect, it } from 'vitest'
import { shortModelName } from './model-name'

describe('shortModelName', () => {
  it('keeps only the model of "Provider (model)"', () => {
    expect(shortModelName('DeepSeek API (DeepSeek V4.1 Flash 1017)')).toBe('DeepSeek V4.1 Flash 1017')
    expect(shortModelName('Fake (fake-1)')).toBe('fake-1')
    expect(shortModelName('OpenAI (gpt-5 (preview))')).toBe('gpt-5 (preview)')
  })

  it('leaves a name without a provider as it is, and names an empty one', () => {
    expect(shortModelName('Chatbox-AI-3.5')).toBe('Chatbox-AI-3.5')
    expect(shortModelName('GPT-4 (0613)')).toBe('0613') // indistinguishable from "Provider (model)"
    expect(shortModelName('')).toBe('unknown')
    expect(shortModelName(undefined)).toBe('unknown')
  })
})
