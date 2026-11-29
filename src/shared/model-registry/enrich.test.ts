import { describe, expect, it } from 'vitest'
import { applyDefaultModelCapabilities, isModelInRegistry } from './enrich'

describe('applyDefaultModelCapabilities', () => {
  it('adds tool_use to unknown chat models without capabilities', () => {
    expect(applyDefaultModelCapabilities({ modelId: 'qwen-local' }, 'custom-provider-1')).toEqual({
      modelId: 'qwen-local',
      capabilities: ['tool_use'],
    })
    expect(
      applyDefaultModelCapabilities({ modelId: 'qwen-local', type: 'chat', capabilities: [] }, 'custom-provider-1')
    ).toEqual({ modelId: 'qwen-local', type: 'chat', capabilities: ['tool_use'] })
  })

  it('keeps existing capabilities', () => {
    const model = { modelId: 'qwen-local', capabilities: ['vision' as const] }
    expect(applyDefaultModelCapabilities(model, 'custom-provider-1')).toBe(model)
  })

  it('skips non-chat models', () => {
    const model = { modelId: 'bge-m3', type: 'embedding' }
    expect(applyDefaultModelCapabilities(model, 'custom-provider-1')).toBe(model)
  })

  it('leaves registry-known models to the registry', () => {
    expect(isModelInRegistry('MiniMax-M2.5', 'minimax-cn')).toBe(true)
    const model = { modelId: 'MiniMax-M2.5' }
    expect(applyDefaultModelCapabilities(model, 'minimax-cn')).toBe(model)
  })
})
