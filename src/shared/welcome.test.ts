import { describe, expect, it } from 'vitest'
import { openaiProvider } from './providers/definitions/openai'
import {
  CHATGPT_DEFAULT_MODEL,
  chatgptSignInPatch,
  DEEPSEEK_DEFAULT_MODEL,
  deepseekKeyPatch,
  isChatModel,
  openrouterChoices,
  type OpenRouterModel,
  priceLabel,
  speechLanguageFor,
  toChoice,
} from './welcome'

describe('deepseekKeyPatch', () => {
  it('sets the key, the fast model as the default and for naming chats, and DeepSeek search, on a fresh profile', () => {
    const patch = deepseekKeyPatch({}, 'sk-1')
    expect(patch.apiKey).toEqual({ provider: 'deepseek', key: 'sk-1' })
    expect(patch.defaultChatModel).toEqual({ provider: 'deepseek', model: DEEPSEEK_DEFAULT_MODEL })
    expect(patch.threadNamingModel?.model).toBe(DEEPSEEK_DEFAULT_MODEL)
    expect(patch.webSearchProvider).toBe('deepseek')
    expect(patch.newChatsWebSearch).toBe(true)
    expect(patch.applied.map((a) => a.kind)).toEqual([
      'key',
      'default-model',
      'title-model',
      'web-search',
      'new-chat-search',
    ])
  })

  it('does not replace what the user already chose', () => {
    const patch = deepseekKeyPatch(
      {
        defaultChatModel: { provider: 'openai', model: 'x' },
        threadNamingModel: { provider: 'openai', model: 'y' },
        extension: { webSearch: { provider: 'tavily' } },
        newChatsWebSearch: false,
      },
      'sk-2'
    )
    expect(patch.defaultChatModel).toBeUndefined()
    expect(patch.threadNamingModel).toBeUndefined()
    expect(patch.webSearchProvider).toBeUndefined()
    expect(patch.newChatsWebSearch).toBeUndefined()
    expect(patch.applied).toEqual([{ kind: 'key', provider: 'deepseek' }])
  })

  it('treats the factory web search (Bing) as not chosen, and leaves a choice about new chats alone', () => {
    const patch = deepseekKeyPatch({ extension: { webSearch: { provider: 'bing' } }, newChatsWebSearch: false }, 'k')
    expect(patch.webSearchProvider).toBe('deepseek')
    expect(patch.newChatsWebSearch).toBeUndefined()
  })
})

const model = (id: string, over: Partial<OpenRouterModel> = {}): OpenRouterModel => ({
  id,
  name: `${id.split('/')[0]}: ${id.split('/')[1]}`,
  created: 1,
  context_length: 1_000_000,
  pricing: { prompt: '0.0000001', completion: '0.0000005' },
  architecture: { input_modalities: ['text'], output_modalities: ['text'] },
  supported_parameters: ['tools', 'temperature'],
  ...over,
})

describe('isChatModel', () => {
  it('wants text out, tool calls and no variant suffix', () => {
    expect(isChatModel(model('a/b'))).toBe(true)
    expect(isChatModel(model('a/b:batch'))).toBe(false)
    expect(isChatModel(model('a/b', { supported_parameters: ['temperature'] }))).toBe(false)
    expect(isChatModel(model('a/image', { architecture: { output_modalities: ['image', 'text'] } }))).toBe(false)
  })
})

describe('openrouterChoices', () => {
  it('offers the newest two models of each known vendor, in the order of vendors, and every chat model to search', () => {
    const list = [
      model('openai/old', { created: 1 }),
      model('anthropic/mid', { created: 5 }),
      model('anthropic/new', { created: 9 }),
      model('anthropic/oldest', { created: 2 }),
      model('openai/new', { created: 8 }),
      model('unknown-vendor/x', { created: 100 }),
      model('anthropic/new:batch', { created: 99 }),
    ]
    const { suggested, all } = openrouterChoices(list)
    expect(suggested.map((c) => c.id)).toEqual(['anthropic/new', 'anthropic/mid', 'openai/new', 'openai/old'])
    expect(all.map((c) => c.id)).toContain('unknown-vendor/x')
    expect(all.map((c) => c.id)).not.toContain('anthropic/new:batch')
  })

  it('gives a model its readable name, context and price per million tokens', () => {
    const c = toChoice(
      model('deepseek/flash', {
        name: 'DeepSeek: V4 Flash',
        pricing: { prompt: '0.00000015', completion: '0.0000006' },
      })
    )
    expect(c).toMatchObject({
      id: 'deepseek/flash',
      name: 'V4 Flash',
      vendor: 'deepseek',
      contextLength: 1_000_000,
      inputPerMillion: 0.15,
      outputPerMillion: 0.6,
    })
    expect(priceLabel(c)).toBe('$0.15 / $0.6')
    expect(priceLabel({ id: 'x', name: 'x', vendor: 'x' })).toBe('')
  })
})

describe('speechLanguageFor', () => {
  it('takes the language of the interface when speech recognition knows it, and otherwise lets it detect', () => {
    const supported = ['ru', 'en', 'zh', 'pt']
    expect(speechLanguageFor('ru', supported)).toBe('ru')
    expect(speechLanguageFor('zh-Hans', supported)).toBe('zh')
    expect(speechLanguageFor('pt-BR', supported)).toBe('pt')
    expect(speechLanguageFor('sv', supported)).toBe('')
  })
})

describe('chatgptSignInPatch', () => {
  it('sets a model that the free plan has, and no key', () => {
    const patch = chatgptSignInPatch({})
    expect(patch.apiKey).toBeUndefined()
    expect(patch.defaultChatModel).toEqual({ provider: 'openai', model: CHATGPT_DEFAULT_MODEL })
    expect(patch.threadNamingModel).toEqual(patch.defaultChatModel)
    expect(patch.applied.map((a) => a.kind)).toEqual(['sign-in', 'default-model', 'title-model'])
    // it is among the models of the provider
    expect(openaiProvider.defaultSettings?.models?.map((m) => m.modelId)).toContain(CHATGPT_DEFAULT_MODEL)
  })
  it('leaves what was chosen', () => {
    const own = { provider: 'deepseek', model: 'x' }
    const patch = chatgptSignInPatch({ defaultChatModel: own, threadNamingModel: own })
    expect(patch).toEqual({ applied: [{ kind: 'sign-in', provider: 'openai' }] })
  })
})
