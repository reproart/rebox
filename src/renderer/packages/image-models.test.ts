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
  it('of an account signed in with ChatGPT are not those of the API, and none on the free plan', () => {
    const token = (plan: string) =>
      ['h', btoa(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_plan_type: plan } })), 's'].join('.')
    const signedIn = (accessToken: string, mode = 'oauth') =>
      imageModelGroups([
        provider('openai', { models: [image], activeAuthMode: mode, oauth: { accessToken } } as Partial<ProviderInfo>),
      ])
    expect(signedIn(token('plus'))[0].models).toEqual([{ modelId: 'chatgpt-image', displayName: 'ChatGPT' }])
    expect(signedIn('not to be read')[0].models).toHaveLength(1)
    expect(signedIn(token('free'))).toEqual([])
    // with the key in use the account does not matter
    expect(signedIn(token('free'), 'apikey')[0].models.map((m) => m.modelId)).toContain('flux')
  })
  it('that are gone give way to another of the same provider', () => {
    const groups = imageModelGroups([provider('gemini'), provider('openai')])
    expect(chatPictureModel(groups, { provider: 'openai', model: 'gpt-image-1-mini' })?.provider).toBe('openai')
  })
})
