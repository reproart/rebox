import { describe, expect, it, vi } from 'vitest'
import type { ModelDependencies } from '../../../types/adapters'
import OpenRouter from './openrouter'
import { buildOpenRouterImageRequest, OPENROUTER_IMAGES_URL, parseOpenRouterImageResponse } from './openrouter-images'

describe('buildOpenRouterImageRequest', () => {
  it('builds a single-image request with aspect ratio and references', () => {
    expect(
      buildOpenRouterImageRequest({
        modelId: 'bytedance-seed/seedream-5-5',
        prompt: 'a fox',
        aspectRatio: '16:9',
        images: [{ imageUrl: 'data:image/png;base64,AAA' }],
      })
    ).toEqual({
      model: 'bytedance-seed/seedream-5-5',
      prompt: 'a fox',
      n: 1,
      response_format: 'b64_json',
      aspect_ratio: '16:9',
      input_references: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } }],
    })
  })

  it('omits auto aspect ratio and empty references', () => {
    const body = buildOpenRouterImageRequest({ modelId: 'm', prompt: 'p', aspectRatio: 'auto', images: [] })
    expect(body).not.toHaveProperty('aspect_ratio')
    expect(body).not.toHaveProperty('input_references')
  })
})

describe('parseOpenRouterImageResponse', () => {
  it('turns base64 items into data URLs, guessing the media type when missing', () => {
    expect(
      parseOpenRouterImageResponse({
        data: [
          { b64_json: 'iVBORw0KGgo', media_type: 'image/png' },
          { b64_json: '/9j/4AAQ' },
          { b64_json: 'data:image/webp;base64,UklGR' },
          { url: 'https://example.com/signed.png' },
          {},
        ],
      })
    ).toEqual([
      'data:image/png;base64,iVBORw0KGgo',
      'data:image/jpeg;base64,/9j/4AAQ',
      'data:image/webp;base64,UklGR',
      'https://example.com/signed.png',
    ])
  })

  it('returns nothing for malformed responses', () => {
    expect(parseOpenRouterImageResponse(null)).toEqual([])
    expect(parseOpenRouterImageResponse({ error: { message: 'x' } })).toEqual([])
  })
})

describe('OpenRouter.paint', () => {
  function createModel(apiRequest: ReturnType<typeof vi.fn>) {
    const dependencies = { request: { apiRequest } } as unknown as ModelDependencies
    return new OpenRouter(
      { apiKey: 'or-key', model: { modelId: 'bytedance-seed/seedream-5-5', type: 'image' } },
      dependencies
    )
  }

  it('sends one Image API request per image without retries', async () => {
    const apiRequest = vi
      .fn()
      .mockResolvedValue({ json: async () => ({ data: [{ b64_json: 'iVBOR', media_type: 'image/png' }] }) })
    const callback = vi.fn()
    const model = createModel(apiRequest)

    const result = await model.paint({ prompt: 'a fox', num: 2, aspectRatio: '1:1' }, undefined, callback)

    expect(result).toEqual(['data:image/png;base64,iVBOR', 'data:image/png;base64,iVBOR'])
    expect(callback).toHaveBeenCalledTimes(2)
    expect(apiRequest).toHaveBeenCalledTimes(2)
    const call = apiRequest.mock.calls[0][0]
    expect(call).toMatchObject({ url: OPENROUTER_IMAGES_URL, method: 'POST', retry: 0 })
    expect(call.headers.Authorization).toBe('Bearer or-key')
    expect(JSON.parse(call.body)).toMatchObject({ model: 'bytedance-seed/seedream-5-5', n: 1, aspect_ratio: '1:1' })
  })

  it('throws when the API returns no images', async () => {
    const model = createModel(vi.fn().mockResolvedValue({ json: async () => ({ data: [] }) }))
    await expect(model.paint({ prompt: 'a fox', num: 1 })).rejects.toThrow('no images')
  })
})
