import type { SearchResult } from '@shared/types'
import { type FetchOptions, ofetch } from 'ofetch'

export interface ParseLinkResult {
  url: string
  title: string
  content: string
}

abstract class WebSearch {
  abstract search(query: string, signal?: AbortSignal): Promise<SearchResult>

  supportsParseLink = false

  /**
   * Parse/extract readable content from a URL.
   * Override in subclasses that support this capability.
   */
  async parseLink(_url: string, _signal?: AbortSignal): Promise<ParseLinkResult | null> {
    return null
  }

  async fetch(url: string, options: FetchOptions) {
    return ofetch(url, {
      // Rebox: a rate-limited or briefly failing search API is tried again instead of giving an empty result
      retry: 2,
      retryDelay: (context) => {
        const seconds = Number(context.response?.headers.get('retry-after'))
        return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, 4000) : 1500
      },
      retryStatusCodes: [408, 409, 425, 429, 500, 502, 503, 504],
      ...options,
    })
  }
}

export default WebSearch
