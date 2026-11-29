import { describe, expect, it, vi } from 'vitest'
import type { ModelDependencies } from '../types/adapters'
import { fetchRemoteModels } from './openai-compatible'

function deps(data: unknown[]) {
  return {
    request: { apiRequest: vi.fn().mockResolvedValue({ json: async () => ({ data }) }) },
  } as unknown as ModelDependencies
}

describe('fetchRemoteModels image models', () => {
  it('marks OpenRouter image-output models as image type, keeping chat models as chat', async () => {
    const models = await fetchRemoteModels(
      { apiHost: 'https://openrouter.ai/api/v1', apiKey: 'k' },
      deps([
        {
          id: 'bytedance-seed/seedream-5-5',
          architecture: { input_modalities: ['text', 'image'], output_modalities: ['image'] },
        },
        { id: 'google/gemini-3-flash-image', architecture: { output_modalities: ['image', 'text'] } },
        { id: 'openai/some-chat-model', architecture: { output_modalities: ['text', 'image'] } },
        { id: 'qwen/qwen4-max', architecture: { output_modalities: ['text'] } },
        { id: 'no-architecture' },
      ])
    )
    expect(models.map((m) => [m.modelId, m.type])).toEqual([
      ['bytedance-seed/seedream-5-5', 'image'],
      ['google/gemini-3-flash-image', 'image'],
      ['openai/some-chat-model', 'chat'],
      ['qwen/qwen4-max', 'chat'],
      ['no-architecture', 'chat'],
    ])
  })
})
