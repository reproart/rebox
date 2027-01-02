import { ApiError } from '@shared/models/errors'
import type { Message } from '@shared/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  answer: undefined as unknown,
  show: vi.fn(),
  paint: vi.fn(),
  kept: new Map<string, string>(),
}))
vi.mock('@ebay/nice-modal-react', () => ({ default: { show: h.show, hide: vi.fn() } }))
vi.mock('@/adapters', () => ({
  createModelDependencies: async () => ({
    storage: {
      saveImage: async (folder: string, data: string) => {
        const key = `${folder}/${h.kept.size + 1}`
        h.kept.set(key, data)
        return key
      },
      getImage: async (key: string) => h.kept.get(key) ?? '',
    },
  }),
}))
vi.mock('@/platform', () => ({ default: { type: 'desktop', getConfig: async () => ({}) } }))
vi.mock('@/stores/settingsStore', () => ({
  settingsStore: { getState: () => ({ ...h.settings, getSettings: () => h.settings }) },
}))
vi.mock('@/hooks/useProviders', () => ({
  setUpProviders: () => [{ id: 'own', name: 'Own', type: 'openai', isCustom: true, models: h.settings.models }],
}))
vi.mock('@shared/providers', () => ({ getModel: () => ({ paint: h.paint }) }))

import { failureText } from '@/utils/failure-text'
import { picturesAccessFor } from './pictures-access'

const PNG = 'data:image/png;base64,AAAA'
const attached = { id: 'u', role: 'user', contentParts: [{ type: 'image', storageKey: 'mine' }] } as unknown as Message

beforeEach(() => {
  h.settings = { models: [{ modelId: 'flux', type: 'image' }] }
  h.show.mockReset().mockImplementation(async () => h.answer)
  h.paint.mockReset().mockResolvedValue([PNG])
  h.kept = new Map([['mine', 'data:image/png;base64,MINE']])
  h.answer = { draw: true }
})

describe('drawing in a chat', () => {
  it('is not offered when switched off, or without a picture model', () => {
    expect(picturesAccessFor('a', [])).toBeDefined()
    h.settings.picturesInChat = false
    expect(picturesAccessFor('a', [])).toBeUndefined()
    h.settings = { models: [{ modelId: 'chat', type: 'chat' }] }
    expect(picturesAccessFor('a', [])).toBeUndefined()
  })

  it('asks each time, draws nothing on a no, and names the pictures in turn', async () => {
    const access = picturesAccessFor('b', [])
    h.answer = undefined
    expect(await access?.draw({ prompt: 'x' })).toEqual({ status: 'declined' })
    expect(h.paint).not.toHaveBeenCalled()
    h.answer = { draw: true }
    const both = await Promise.all([access?.draw({ prompt: 'x' }), access?.draw({ prompt: 'y' })])
    expect(both).toMatchObject([{ id: 'p1', model: 'flux', mimeType: 'image/png' }, { id: 'p2' }])
    expect(h.show).toHaveBeenCalledTimes(3)
  })

  it('asks no more in this chat when told so, and still in another', async () => {
    h.answer = { draw: true, always: true }
    await picturesAccessFor('c', [])?.draw({ prompt: 'x' })
    await picturesAccessFor('c', [])?.draw({ prompt: 'x' })
    expect(h.show).toHaveBeenCalledTimes(1)
    await picturesAccessFor('d', [])?.draw({ prompt: 'x' })
    expect(h.show).toHaveBeenCalledTimes(2)
  })

  it('changes a picture of the user, or one drawn in the same answer', async () => {
    const access = picturesAccessFor('e', [attached])
    await access?.draw({ prompt: 'lighter', from: 'attached' })
    expect(h.show).toHaveBeenLastCalledWith('draw-picture', { prompt: 'lighter', sourceKey: 'mine' })
    expect(h.paint.mock.calls[0][0]).toMatchObject({ images: [{ imageUrl: 'data:image/png;base64,MINE' }] })
    await access?.draw({ prompt: 'darker', from: 'P1' })
    expect(h.paint.mock.calls[1][0]).toMatchObject({ images: [{ imageUrl: PNG }] })
    expect(await access?.draw({ prompt: 'x', from: 'p9' })).toEqual({ status: 'no-source' })
  })

  it('stops with the answer', async () => {
    const stop = new AbortController()
    h.show.mockImplementation(() => new Promise(() => {}))
    const drawing = picturesAccessFor('f', [])?.draw({ prompt: 'x' }, stop.signal)
    setTimeout(() => stop.abort(), 5)
    expect(await drawing).toEqual({ status: 'declined' })
    expect(h.paint).not.toHaveBeenCalled()
  })

  it('tells what the provider said', () => {
    expect(failureText(new ApiError('Status Code 400', '{"error":{"message":"not allowed"}}'))).toBe(
      'API Error: Status Code 400: not allowed'
    )
    expect(failureText(new ApiError('Status Code 502', 'Bad gateway'))).toContain('Bad gateway')
    expect(failureText(new Error('offline'))).toBe('offline')
  })
})
