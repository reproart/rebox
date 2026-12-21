import { cachified } from '@epic-web/cachified'
import { realLink } from '@shared/search-links'
import { ModelProviderEnum, type SearchResultItem } from '@shared/types'
import { truncate } from 'lodash'
import platform from '@/platform'
import { getExtensionSettings, getLanguage } from '@/stores/settingActions'
import { settingsStore } from '@/stores/settingsStore'
import { ChatboxAIAPIError } from '../../../shared/models/errors'
import type WebSearch from './base'
import { BingSearch } from './bing'
import { BingNewsSearch } from './bing-news'
import { BochaSearch } from './bocha'
import { BraveSearch } from './brave'
import { DeepSeekSearch } from './deepseek'
import { isLocalReaderAvailable } from './local-reader'
import { QueritSearch } from './querit'
import { createRateGate } from './rate-gate'
import { TavilySearch } from './tavily'

const MAX_CONTEXT_ITEMS = 10
// one request per second per provider is the strictest limit among them (Brave, free plan)
const searchGate = createRateGate(1100)

/**
 * DeepSeek search uses the regular DeepSeek API key: prefer the one entered in web search
 * settings, otherwise reuse the key of the configured DeepSeek model provider.
 */
export function getDeepSeekSearchApiKey(): string {
  const own = getExtensionSettings().webSearch.deepseekApiKey?.trim()
  if (own) return own
  return settingsStore.getState().providers?.[ModelProviderEnum.DeepSeek]?.apiKey?.trim() || ''
}

// 根据配置的搜索提供方来选择搜索服务
function getSearchProviders() {
  const settings = getExtensionSettings()

  const selectedProviders: WebSearch[] = []
  const provider = settings.webSearch.provider
  const language = getLanguage()

  switch (provider) {
    case 'bing':
      selectedProviders.push(new BingSearch())
      if (language !== 'zh-Hans' && platform.type !== 'mobile') {
        selectedProviders.push(new BingNewsSearch()) // 国内和移动端容易被重定向到 Bing 首页
      }
      break
    case 'tavily':
      if (!settings.webSearch.tavilyApiKey) {
        throw ChatboxAIAPIError.fromCodeName('tavily_api_key_required', 'tavily_api_key_required')
      }
      selectedProviders.push(new TavilySearch(settings.webSearch.tavilyApiKey))
      break
    case 'bocha':
      if (!settings.webSearch.bochaApiKey) {
        throw ChatboxAIAPIError.fromCodeName('bocha_api_key_required', 'bocha_api_key_required')
      }
      selectedProviders.push(new BochaSearch(settings.webSearch.bochaApiKey))
      break
    case 'querit':
      if (!settings.webSearch.queritApiKey) {
        throw ChatboxAIAPIError.fromCodeName('querit_api_key_required', 'querit_api_key_required')
      }
      selectedProviders.push(
        new QueritSearch(
          settings.webSearch.queritApiKey,
          settings.webSearch.queritMaxResults,
          settings.webSearch.queritTimeRange
        )
      )
      break
    case 'deepseek': {
      const apiKey = getDeepSeekSearchApiKey()
      if (!apiKey) {
        throw ChatboxAIAPIError.fromCodeName('deepseek_search_api_key_required', 'deepseek_search_api_key_required')
      }
      selectedProviders.push(new DeepSeekSearch(apiKey, MAX_CONTEXT_ITEMS))
      break
    }
    case 'brave':
      if (!settings.webSearch.braveApiKey) {
        throw ChatboxAIAPIError.fromCodeName('brave_api_key_required', 'brave_api_key_required')
      }
      selectedProviders.push(new BraveSearch(settings.webSearch.braveApiKey, MAX_CONTEXT_ITEMS))
      break
    default:
      throw new Error(`Unsupported search provider: ${provider}`)
  }

  return selectedProviders
}

async function _searchRelatedResults(query: string, signal?: AbortSignal) {
  const providers = getSearchProviders()
  const results = await Promise.all(
    providers.map(async (provider) => {
      try {
        const result = await searchGate(() => provider.search(query, signal), signal)
        console.debug(`web search result for "${query}":`, result.items)
        return result
      } catch (err) {
        console.error(err)
        // Rebox: keep the reason; an API error must not look like "nothing found" to the model
        return { items: [], error: err instanceof Error ? err.message : String(err) }
      }
    })
  )

  if (results.length > 0 && results.every((r) => 'error' in r && r.error)) {
    const reason = truncate(results.map((r) => ('error' in r ? r.error : '')).join('; '), { length: 300 })
    throw new Error(`Web search failed: ${reason}`)
  }

  const items: SearchResultItem[] = []

  // add items in turn
  let i = 0
  let hasMore = false
  do {
    hasMore = false
    for (const result of results) {
      const item = result.items[i]
      if (item) {
        hasMore = true
        items.push(item)
      } else {
      }
    }
    i++
  } while (hasMore && items.length < MAX_CONTEXT_ITEMS)

  console.debug('web search items', items)

  return items.map((item) => ({
    title: item.title,
    snippet: truncate(item.snippet, { length: 150 }),
    // Bing gives its own redirects: the model gets (and reads) the address of the site itself
    link: realLink(item.link),
  }))
}

const cache = new Map()

export const webSearchExecutor = async (
  { query }: { query: string },
  { abortSignal }: { abortSignal?: AbortSignal }
) => {
  const searchResults = await cachified({
    cache,
    key: `search-context:${query}`,
    ttl: 1000 * 60 * 5,
    getFreshValue: () => _searchRelatedResults(query, abortSignal),
  })
  return searchResults.length > 0
    ? { query, searchResults }
    : {
        query,
        searchResults,
        note: 'The search worked but found nothing for this query. Try other wording, a shorter query or another language.',
      }
}

/**
 * Single source of truth: which configured providers offer the parse_link tool.
 * Keep in sync with the provider classes' `supportsParseLink` flags.
 */
export const PROVIDERS_WITH_PARSE_LINK: ReadonlySet<string> = new Set(['tavily', 'deepseek'])

/**
 * Whether parse_link reads pages in this app: on desktop, when the user chose so (the default) or
 * when the search provider has no extract API of its own.
 */
export function isLocalPageReaderActive(provider = getExtensionSettings().webSearch.provider): boolean {
  if (!isLocalReaderAvailable()) return false
  const mode = getExtensionSettings().webSearch.pageReader ?? 'local'
  return mode === 'local' || !PROVIDERS_WITH_PARSE_LINK.has(provider)
}

/** Whether the model gets parse_link with this search provider. */
export function canReadPages(provider = getExtensionSettings().webSearch.provider): boolean {
  return isLocalPageReaderActive(provider) || PROVIDERS_WITH_PARSE_LINK.has(provider)
}

/**
 * Returns the first configured search provider that supports parseLink.
 * Throws the underlying provider error (e.g. missing API key) — caller decides how to handle.
 */
export function getParseLinkProvider(): WebSearch | null {
  const providers = getSearchProviders()
  return providers.find((p) => p.supportsParseLink) ?? null
}

export type { SearchResultItem }
