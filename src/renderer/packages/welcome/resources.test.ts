import { describe, expect, it, vi } from 'vitest'

vi.mock('../local-embeddings', () => ({
  cancelLocalEmbeddingsDownload: vi.fn(),
  getLocalEmbeddingsStatus: vi.fn(),
  startLocalEmbeddingsDownload: vi.fn(),
}))
vi.mock('../voice/api', () => ({ voiceApi: {}, voiceAvailable: () => true }))
vi.mock('../zim', () => ({
  cancelKiwixDownload: vi.fn(),
  downloadKiwix: vi.fn(),
  getZimStatus: vi.fn(),
  isZimSupported: () => true,
}))

const { isBusy, pendingResources } = await import('./resources')

const all = { voice: true, embeddings: true, kiwix: true }
const state = (id: 'voice' | 'embeddings' | 'kiwix', s: string) => ({ id, state: s }) as never

describe('isBusy', () => {
  it('counts a download and the making ready of a downloaded model: the page must keep looking until it is installed', () => {
    expect(isBusy({ state: 'downloading' })).toBe(true)
    expect(isBusy({ state: 'converting' })).toBe(true)
    expect(isBusy({ state: 'installed' })).toBe(false)
    expect(isBusy({ state: 'not-installed' })).toBe(false)
    expect(isBusy({ state: 'error' })).toBe(false)
  })
})

describe('pendingResources', () => {
  it('is what was chosen and is not installed, on its way, or impossible here', () => {
    const states = [state('voice', 'installed'), state('embeddings', 'not-installed'), state('kiwix', 'unsupported')]
    expect(pendingResources(states, all).map((r) => r.id)).toEqual(['embeddings'])
  })

  it('is empty while the chosen things are on their way (the model being made ready included)', () => {
    const states = [state('voice', 'downloading'), state('embeddings', 'converting'), state('kiwix', 'installed')]
    expect(pendingResources(states, all)).toEqual([])
  })

  it('leaves out what the user unchecked, and keeps a failed one to be tried again', () => {
    const states = [state('voice', 'not-installed'), state('embeddings', 'error'), state('kiwix', 'not-installed')]
    expect(pendingResources(states, { voice: false, embeddings: true, kiwix: false }).map((r) => r.id)).toEqual([
      'embeddings',
    ])
    expect(pendingResources([], all)).toEqual([])
  })
})
