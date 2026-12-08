import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'

// Rebox: links are fetched and parsed locally in the main process (no CORS limits here),
// instead of being sent to the upstream cors-proxy.chatboxai.app service.

const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'

/** A page larger than this is refused (it would be read whole into memory) */
export const MAX_PAGE_BYTES = 5 * 1024 * 1024

/** The body as text, stopping with an error once it passes the limit (Content-Length or not) */
export async function readLimitedText(res: Response, limit = MAX_PAGE_BYTES): Promise<string> {
  const declared = Number(res.headers.get('content-length'))
  if (declared > limit)
    throw new Error(`The page is too large (${Math.round(declared / 1024 / 1024)} MB, limit ${limit / 1024 / 1024} MB)`)
  if (!res.body) return res.text()
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let received = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    received += value.byteLength
    if (received > limit) {
      await reader.cancel().catch(() => undefined)
      throw new Error(`The page is too large (limit ${limit / 1024 / 1024} MB)`)
    }
    text += decoder.decode(value, { stream: true })
  }
  return text + decoder.decode()
}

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
  const body = await readLimitedText(res)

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
