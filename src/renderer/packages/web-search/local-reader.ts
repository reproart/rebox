import { v4 as uuidv4 } from 'uuid'
import platform from '@/platform'
import { getExtensionSettings } from '@/stores/settingActions'
import type { ParseLinkResult } from './base'

// Rebox: reads a web page in the main process (see src/main/web-fetch), so parse_link works with
// any search provider, not only those that sell an extract API.

type DesktopWebFetch = {
  webFetch(
    url: string,
    requestId: string,
    opts?: { render?: boolean }
  ): Promise<
    { ok: true; url: string; title: string; content: string; sourceTruncated: boolean } | { ok: false; error: string }
  >
  cancelWebFetch(requestId: string): Promise<void>
}

const CACHE_TTL_MS = 10 * 60 * 1000
const CACHE_MAX = 30
const cache = new Map<string, { at: number; value: ParseLinkResult }>()

export function isLocalReaderAvailable(): boolean {
  return platform.type === 'desktop'
}

export async function readPageLocally(url: string, signal?: AbortSignal): Promise<ParseLinkResult> {
  const hit = cache.get(url)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value

  const desktop = platform as unknown as DesktopWebFetch
  const requestId = uuidv4()
  const onAbort = () => void desktop.cancelWebFetch(requestId).catch(() => {})
  if (signal?.aborted) throw signal.reason ?? new Error('aborted')
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const result = await desktop.webFetch(url, requestId, {
      render: getExtensionSettings().webSearch.renderJsPages !== false,
    })
    if (signal?.aborted) throw signal.reason ?? new Error('aborted')
    if (!result.ok) throw new Error(result.error)
    const content = result.sourceTruncated
      ? `${result.content}\n\n[The page is larger than 5 MB; only the beginning was downloaded.]`
      : result.content
    if (!content.trim()) {
      throw new Error(
        'The page has no readable text. It may block automated requests or need a login; try another source.'
      )
    }
    const value: ParseLinkResult = { url: result.url, title: result.title, content }
    cache.set(url, { at: Date.now(), value })
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string)
    return value
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}
