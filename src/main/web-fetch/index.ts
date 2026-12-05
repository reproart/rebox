import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { extractPage } from './extract'
import { decodeBody, fetchPage } from './fetch-page'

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
}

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

export async function webFetch(url: string, options: WebFetchOptions = {}): Promise<WebFetchResult> {
  const page = await fetchPage(url, {
    signal: options.signal,
    timeoutMs: options.timeoutMs,
    allowPrivate: options.allowPrivate,
  })
  const contentType = page.contentType
  const hostname = new URL(page.url).hostname

  const docExt = documentExtension(contentType, page.url)
  if (docExt) {
    if (!options.parseDocument) throw new Error('Reading documents is not available here')
    if (page.truncated) {
      throw new Error(
        'The document is larger than 5 MB and cannot be read from a link; download it and attach the file'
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
    const { title, markdown } = extractPage(text, page.url)
    return { url: page.url, title: title || hostname, content: markdown, sourceTruncated: page.truncated }
  }
  return { url: page.url, title: hostname, content: text.trim(), sourceTruncated: page.truncated }
}
