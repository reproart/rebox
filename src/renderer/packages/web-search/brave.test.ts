import { describe, expect, it, vi } from 'vitest'
import { BRAVE_SEARCH_URL, BraveSearch } from './brave'

describe('BraveSearch', () => {
  it('sends the subscription token and maps web results', async () => {
    const search = new BraveSearch('brave-key', 7)
    const fetchSpy = vi.spyOn(search, 'fetch').mockResolvedValueOnce({
      type: 'search',
      web: {
        type: 'search',
        results: [
          {
            title: 'Python <strong>Frameworks</strong>',
            url: 'https://example.com/py',
            description: 'Tom &amp; Jerry',
          },
          { title: 'Extra', url: 'https://example.com/extra', extra_snippets: ['first extra'] },
          { title: 'missing url' },
        ],
      },
    } as never)

    const result = await search.search('python frameworks')

    expect(fetchSpy).toHaveBeenCalledWith(
      BRAVE_SEARCH_URL,
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ 'X-Subscription-Token': 'brave-key' }),
        query: expect.objectContaining({ q: 'python frameworks', count: '7' }),
      })
    )
    expect(result.items).toEqual([
      { title: 'Python Frameworks', link: 'https://example.com/py', snippet: 'Tom & Jerry' },
      { title: 'Extra', link: 'https://example.com/extra', snippet: 'first extra' },
    ])
  })

  it('returns no items when the response has no web section', async () => {
    const search = new BraveSearch('brave-key')
    vi.spyOn(search, 'fetch').mockResolvedValueOnce({ type: 'search' } as never)
    await expect(search.search('nothing')).resolves.toEqual({ items: [] })
  })
})
