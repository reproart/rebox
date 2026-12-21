import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { isChallengePage, withoutChallengeParams } from './challenge'
import { extractPage, isShellLike, proseLength } from './extract'
import { decodeBody, fetchPage, HttpStatusError } from './fetch-page'
import type { RenderedPage } from './render-page'

export interface WebFetchResult {
  url: string
  title: string
  /** Markdown (plain text for non-HTML) */
  content: string
  /** the page was larger than the download limit */
  sourceTruncated: boolean
}

export interface WebFetchOptions {
  signal?: AbortSignal
  timeoutMs?: number
  allowPrivate?: boolean
  /** turns a downloaded document (PDF, Office, EPUB) into text; injected so tests need no Electron */
  parseDocument?: (filePath: string) => Promise<string>
  /**
   * Loads a page in a hidden browser and returns its HTML after scripts ran. Used when the plain
   * download is refused (403, 429, 503) or gives a page with no text; injected so tests need no Electron.
   */
  renderPage?: (url: string, options: { signal?: AbortSignal }) => Promise<Pick<RenderedPage, 'url' | 'html'>>
}

/** Status codes that bot protection answers with; a real browser often gets through */
const BLOCKED_STATUSES = new Set([403, 429, 503])
/** Below this many characters a page is treated as an empty shell of a script-built site */
const MIN_STATIC_CHARS = 300
const DOCUMENT_TYPES: { match: RegExp; ext: string }[] = [
  { match: /application\/pdf/i, ext: '.pdf' },
  { match: /wordprocessingml/i, ext: '.docx' },
  { match: /spreadsheetml/i, ext: '.xlsx' },
  { match: /presentationml/i, ext: '.pptx' },
  { match: /application\/epub/i, ext: '.epub' },
]
const DOCUMENT_EXTENSIONS = new Set(['.pdf', '.docx', '.xlsx', '.pptx', '.epub'])
const TEXT_TYPE = /^(text\/|application\/(json|xml|xhtml\+xml|javascript|x-yaml|yaml|rss\+xml|atom\+xml|ld\+json))/i
const BINARY_TYPE = /^(image|audio|video|font)\/|application\/(zip|gzip|octet-stream|x-tar|x-7z|x-rar)/i

function documentExtension(contentType: string, url: string): string | null {
  const byType = DOCUMENT_TYPES.find((t) => t.match.test(contentType))
  if (byType) return byType.ext
  const ext = path.extname(new URL(url).pathname).toLowerCase()
  // a generic type with a document extension in the path: trust the extension
  if (DOCUMENT_EXTENSIONS.has(ext) && (!contentType || /octet-stream/i.test(contentType))) return ext
  return null
}

const ANTI_BOT_MESSAGE = 'The site shows an anti-bot check that this app cannot pass; try another source'

async function viaBrowser(url: string, options: WebFetchOptions): Promise<WebFetchResult | null> {
  if (!options.renderPage) return null
  const rendered = await options.renderPage(url, { signal: options.signal })
  const { title, markdown } = extractPage(rendered.html, rendered.url, { images: true })
  if (isChallengePage(title, markdown, rendered.url)) {
    throw new Error(ANTI_BOT_MESSAGE)
  }
  if (!markdown.trim()) return null
  return {
    url: withoutChallengeParams(rendered.url),
    title: title || new URL(rendered.url).hostname,
    content: markdown,
    sourceTruncated: false,
  }
}

export async function webFetch(url: string, options: WebFetchOptions = {}): Promise<WebFetchResult> {
  let page: Awaited<ReturnType<typeof fetchPage>>
  try {
    page = await fetchPage(url, {
      signal: options.signal,
      timeoutMs: options.timeoutMs,
      allowPrivate: options.allowPrivate,
    })
  } catch (err) {
    if (err instanceof HttpStatusError && BLOCKED_STATUSES.has(err.status)) {
      let result: WebFetchResult | null = null
      try {
        result = await viaBrowser(url, options)
      } catch (browserErr) {
        // the browser got further than the plain request: say what it met, not just "403"
        if (browserErr instanceof Error && browserErr.message === ANTI_BOT_MESSAGE) throw browserErr
      }
      if (result) return result
    }
    throw err
  }
  const contentType = page.contentType
  const hostname = new URL(page.url).hostname

  const docExt = documentExtension(contentType, page.url)
  if (docExt) {
    if (!options.parseDocument) throw new Error('Reading documents is not available here')
    if (page.truncated) {
      throw new Error(
        'The document is larger than 50 MB and cannot be read from a link; download it and attach the file to a Knowledge Base'
      )
    }
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rebox-fetch-'))
    const file = path.join(dir, `document${docExt}`)
    try {
      await fs.writeFile(file, page.body as unknown as Uint8Array)
      const text = (await options.parseDocument(file)).trim()
      const name = decodeURIComponent(path.basename(new URL(page.url).pathname)) || hostname
      return { url: page.url, title: name, content: text, sourceTruncated: false }
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  }

  if (BINARY_TYPE.test(contentType) || (contentType && !TEXT_TYPE.test(contentType) && !/html/i.test(contentType))) {
    throw new Error(`Cannot read this kind of content (${contentType || 'unknown type'}) as text`)
  }

  const text = decodeBody(page.body, contentType)
  if (/html/i.test(contentType) || /^\s*(<!doctype html|<html)/i.test(text)) {
    const { title, markdown } = extractPage(text, page.url, { images: true })
    if (isChallengePage(title, markdown)) {
      // a browser may pass it; viaBrowser reports it if it does not
      const rendered = await viaBrowser(page.url, options)
      if (rendered) return rendered
      throw new Error(ANTI_BOT_MESSAGE)
    }
    if (/<script/i.test(text)) {
      // an empty shell, or one with only the menus of the site around it: the text is drawn by scripts
      const small = markdown.length < MIN_STATIC_CHARS
      if (small || isShellLike(markdown)) {
        const rendered = await viaBrowser(page.url, options).catch((err) => {
          // a page with nothing at all, or the answer of an anti-bot check, is told as it is; when there is something
          // to give, a browser that failed leaves it
          if (!markdown.trim() || (err instanceof Error && err.message === ANTI_BOT_MESSAGE)) throw err
          return null
        })
        const better =
          rendered &&
          (small ? rendered.content.length > markdown.length : proseLength(rendered.content) > proseLength(markdown))
        if (rendered && better) return rendered
      }
    }
    return { url: page.url, title: title || hostname, content: markdown, sourceTruncated: page.truncated }
  }
  return { url: page.url, title: hostname, content: text.trim(), sourceTruncated: page.truncated }
}
