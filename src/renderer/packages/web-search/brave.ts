import type { SearchResult } from '@shared/types'
import WebSearch from './base'

// https://api-dashboard.search.brave.com/app/documentation/web-search
export const BRAVE_SEARCH_URL = 'https://api.search.brave.com/res/v1/web/search'

interface BraveWebResult {
  title?: string
  url?: string
  description?: string
  extra_snippets?: string[]
}

/** Brave wraps matched terms in <strong> when text_decorations is on; strip any leftover markup/entities. */
function cleanText(text: string): string {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim()
}

export class BraveSearch extends WebSearch {
  private apiKey: string
  private count: number

  constructor(apiKey: string, count = 10) {
    super()
    this.apiKey = apiKey
    this.count = count
  }

  async search(query: string, signal?: AbortSignal): Promise<SearchResult> {
    const response = await this.fetch(BRAVE_SEARCH_URL, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Subscription-Token': this.apiKey,
      },
      query: {
        q: query,
        count: String(this.count),
        result_filter: 'web',
        text_decorations: 'false',
      },
      signal,
    })

    const results: BraveWebResult[] = Array.isArray(response?.web?.results) ? response.web.results : []
    const items = results
      .filter((r) => r.url)
      .map((r) => ({
        title: cleanText(r.title || r.url || ''),
        link: r.url || '',
        snippet: cleanText(r.description || r.extra_snippets?.[0] || ''),
      }))

    return { items }
  }
}
