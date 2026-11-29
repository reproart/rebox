import { describe, expect, it, vi } from 'vitest'
import { DEEPSEEK_FETCH_URL, DEEPSEEK_SEARCH_URL, DeepSeekSearch } from './deepseek'

describe('DeepSeekSearch', () => {
  it('maps search results and truncates long queries', async () => {
    const search = new DeepSeekSearch('sk-test', 5)
    const fetchSpy = vi.spyOn(search, 'fetch').mockResolvedValueOnce({
      results: [
        { title: 'DeepSeek V4', url: 'https://example.com/v4', snippet: 'short snippet', summary: 'long summary' },
        { title: '', url: 'https://example.com/no-title', snippet: '', summary: 'only summary' },
        { title: 'no url', url: '' },
      ],
    } as never)

    const result = await search.search('x'.repeat(200))

    expect(fetchSpy).toHaveBeenCalledWith(
      DEEPSEEK_SEARCH_URL,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer sk-test' }),
        body: { query: 'x'.repeat(128), count: 5 },
      })
    )
    expect(result.items).toEqual([
      { title: 'DeepSeek V4', link: 'https://example.com/v4', snippet: 'short snippet' },
      { title: 'https://example.com/no-title', link: 'https://example.com/no-title', snippet: 'only summary' },
    ])
  })

  it('returns no items for an empty response', async () => {
    const search = new DeepSeekSearch('sk-test')
    vi.spyOn(search, 'fetch').mockResolvedValueOnce({ results: [] } as never)
    await expect(search.search('nothing')).resolves.toEqual({ items: [] })
  })

  it('parses links via the fetch API, falling back to hostname for title', async () => {
    const search = new DeepSeekSearch('sk-test')
    const fetchSpy = vi.spyOn(search, 'fetch').mockResolvedValueOnce({ title: '', content: '# Page' } as never)

    const result = await search.parseLink('https://example.com/article')

    expect(fetchSpy).toHaveBeenCalledWith(
      DEEPSEEK_FETCH_URL,
      expect.objectContaining({ method: 'POST', body: { url: 'https://example.com/article' } })
    )
    expect(result).toEqual({ url: 'https://example.com/article', title: 'example.com', content: '# Page' })
  })

  it('throws when fetch returns no content', async () => {
    const search = new DeepSeekSearch('sk-test')
    vi.spyOn(search, 'fetch').mockResolvedValueOnce({ title: 'x', content: '' } as never)
    await expect(search.parseLink('https://example.com')).rejects.toThrow()
  })
})
