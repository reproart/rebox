import { describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[], text: [] as Record<string, unknown>[] }))
vi.mock('ai', async (original) => ({
  ...(await original<typeof import('ai')>()),
  experimental_generateImage: async (o: Record<string, unknown>) => {
    h.calls.push(o)
    return { images: [{ mediaType: 'image/png', base64: 'AAAA' }] }
  },
  generateText: async (o: Record<string, unknown>) => {
    h.text.push(o)
    return { files: [{ mediaType: 'image/png', base64: 'AAAA' }] }
  },
}))

import Gemini from '../providers/definitions/models/gemini'
import CustomOpenAI from '../providers/definitions/models/custom-openai'
import OpenAI from '../providers/definitions/models/openai'
import type { ModelDependencies } from '../types/adapters'

const deps = { request: { fetchWithOptions: vi.fn(), apiRequest: vi.fn() } } as unknown as ModelDependencies
const source = { imageUrl: 'data:image/png;base64,AAAA' }

describe('drawing from a picture', () => {
  it('hands the picture and the shape to OpenAI', async () => {
    const model = new OpenAI({ apiKey: 'k', apiHost: 'https://x', model: { modelId: 'gpt-image-1' } } as never, deps)
    await model.paint({ prompt: 'lighter', num: 1, images: [source], aspectRatio: '3:2' })
    await model.paint({ prompt: 'a fox', num: 1, images: [] })
    expect(h.calls[0]).toMatchObject({ prompt: { text: 'lighter', images: [source.imageUrl] }, size: '1536x1024' })
    expect(h.calls[1]).toMatchObject({ prompt: 'a fox' })
    expect(h.calls[1]).not.toHaveProperty('size')
  })
  it("works with a server of one's own, for a model marked as one that draws", async () => {
    const custom = (type?: string) =>
      new CustomOpenAI({ apiKey: 'k', apiHost: 'http://x', model: { modelId: 'flux', type } } as never, deps)
    await custom('image').paint({ prompt: 'a fox', num: 1 })
    expect((h.calls.at(-1)?.model as { modelId: string }).modelId).toBe('flux')
    await expect(custom('chat').paint({ prompt: 'a fox', num: 1 })).rejects.toThrow('support image')
  })
  it('hands the picture to Gemini', async () => {
    const model = new Gemini(
      { geminiAPIKey: 'k', geminiAPIHost: 'https://x', model: { modelId: 'gemini-2.5-flash-image' } } as never,
      deps
    )
    await model.paint({ prompt: 'lighter', num: 1, images: [source] })
    expect(h.text[0].messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'image', image: source.imageUrl },
          { type: 'text', text: 'lighter' },
        ],
      },
    ])
  })
})
