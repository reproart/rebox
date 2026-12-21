// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

const wrapped =
  'https://www.bing.com/ck/a?!&&p=abc&ptn=3&u=a1aHR0cHM6Ly9lbi5tLndpa2lwZWRpYS5vcmcvd2lraS9IZWxsb18oQWRlbGVfc29uZyk&ntb=1'

vi.mock('@/stores/settingActions', () => ({
  getExtensionSettings: () => ({ webSearch: { provider: 'bing', pageReader: 'local' } }),
  getLanguage: () => 'en',
}))
vi.mock('@/stores/settingsStore', () => ({ settingsStore: { getState: () => ({ providers: {} }) } }))
vi.mock('@/platform', () => ({ default: { type: 'desktop' } }))
vi.mock('./bing', () => ({
  BingSearch: class {
    async search() {
      return {
        items: [
          { title: 'Wiki', link: wrapped, snippet: 's' },
          { title: 'Plain', link: 'https://example.com/a', snippet: 't' },
        ],
      }
    }
  },
}))
vi.mock('./bing-news', () => ({
  BingNewsSearch: class {
    async search() {
      return { items: [] }
    }
  },
}))

const { webSearchExecutor } = await import('./index')

describe('web_search results', () => {
  it('give the address of the site, not the redirect of the search engine', async () => {
    const res = await webSearchExecutor({ query: 'hello unwrap' }, {})
    expect(res.searchResults.map((r) => r.link)).toEqual([
      'https://en.m.wikipedia.org/wiki/Hello_(Adele_song)',
      'https://example.com/a',
    ])
  })
})
