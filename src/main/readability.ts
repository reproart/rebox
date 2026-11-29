import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'

// Rebox: links are fetched and parsed locally in the main process (no CORS limits here),
// instead of being sent to the upstream cors-proxy.chatboxai.app service.

const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'

export async function readability(url: string, options: { maxLength?: number; timeoutMs?: number } = {}) {
  const parsed = new URL(url)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`)
  }
  const res = await fetch(parsed, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8' },
    redirect: 'follow',
    signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`)
  }
  const contentType = res.headers.get('content-type') || ''
  const body = await res.text()

  let title = ''
  let text = ''
  if (contentType.includes('html') || /^\s*</.test(body)) {
    const { document } = parseHTML(body)
    title = document.querySelector('title')?.textContent?.trim() || ''
    const article = new Readability(document as unknown as Document).parse()
    title = article?.title?.trim() || title
    text = (article?.textContent || document.body?.textContent || '').replace(/\n{3,}/g, '\n\n').trim()
  } else {
    text = body.trim()
  }
  if (options.maxLength && text.length > options.maxLength) {
    text = `${text.slice(0, options.maxLength)}…`
  }
  return { title: title || parsed.hostname, text }
}
