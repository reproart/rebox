import { ChatboxAIAPIError } from '@shared/models/errors'
import type { SearchResult } from '@shared/types'
import WebSearch, { type ParseLinkResult } from './base'

// https://api-docs.deepseek.com/guides/search/
export const DEEPSEEK_SEARCH_URL = 'https://api.deepseek.com/v1/tools/search'
export const DEEPSEEK_FETCH_URL = 'https://api.deepseek.com/v1/tools/fetch'

const DEEPSEEK_MAX_QUERY_LENGTH = 128

interface DeepSeekSearchItem {
  title?: string
  url?: string
  snippet?: string
  summary?: string
}

export class DeepSeekSearch extends WebSearch {
  private apiKey: string
  private count: number

  override supportsParseLink = true

  constructor(apiKey: string, count = 10) {
    super()
    this.apiKey = apiKey
    this.count = count
  }

  private headers() {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.apiKey}`,
    }
  }

  async search(query: string, signal?: AbortSignal): Promise<SearchResult> {
    const response = await this.fetch(DEEPSEEK_SEARCH_URL, {
      method: 'POST',
      headers: this.headers(),
      // The API rejects queries longer than 128 characters
      body: { query: query.slice(0, DEEPSEEK_MAX_QUERY_LENGTH), count: this.count },
      signal,
    })

    const results: DeepSeekSearchItem[] = Array.isArray(response?.results) ? response.results : []
    const items = results
      .filter((r) => r.url)
      .map((r) => ({
        title: r.title || r.url || '',
        link: r.url || '',
        snippet: r.snippet || r.summary || '',
      }))

    return { items }
  }

  async parseLink(url: string, signal?: AbortSignal): Promise<ParseLinkResult> {
    const response = await this.fetch(DEEPSEEK_FETCH_URL, {
      method: 'POST',
      headers: this.headers(),
      body: { url },
      signal,
    })

    const content = typeof response?.content === 'string' ? response.content : ''
    if (!content) {
      const technical = `DeepSeek fetch API returned no content for ${url}`
      throw ChatboxAIAPIError.fromCodeName(technical, 'parse_link_failed') ?? new Error(technical)
    }

    let title = typeof response?.title === 'string' ? response.title.trim() : ''
    if (!title) {
      try {
        title = new URL(url).hostname
      } catch {
        title = url
      }
    }

    return { url, title, content }
  }
}
