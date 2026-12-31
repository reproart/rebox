import type { ProviderInfo } from '@shared/types'
import { describe, expect, it } from 'vitest'
import { chatPictureModel, imageModelGroups } from './image-models'

const provider = (id: string, over: Partial<ProviderInfo> = {}) =>
  ({ id, name: id, type: 'openai', models: [], ...over }) as unknown as ProviderInfo
const image = { modelId: 'flux', type: 'image' as const, nickname: 'Flux' }
const chat = { modelId: 'chat', type: 'chat' as const }

describe('the picture models', () => {
  it("are those that come with a key, and those marked as such, a server of one's own included", () => {
    const groups = imageModelGroups([
      provider('own', { isCustom: true, models: [chat, image] }),
      provider('words', { isCustom: true, models: [chat] }),
      provider('openrouter', { models: [chat] }),
      provider('openai', { models: [chat] }),
      provider('gemini'),
    ])
    expect(groups.map((g) => g.providerId)).toEqual(['gemini', 'openai', 'own'])
    expect(groups[2]).toMatchObject({ isCustom: true, models: [{ modelId: 'flux', displayName: 'Flux' }] })
  })
  it('give a chat the chosen one while it is there, or the first', () => {
    const groups = imageModelGroups([provider('openai'), provider('own', { isCustom: true, models: [image] })])
    expect(chatPictureModel(groups, { provider: 'own', model: 'flux' })?.name).toBe('Flux')
    expect(chatPictureModel(groups, { provider: 'gone', model: 'flux' })?.provider).toBe('openai')
    expect(chatPictureModel([], { provider: 'own', model: 'flux' })).toBeUndefined()
  })
})
