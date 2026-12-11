import http from 'node:http'
import https from 'node:https'
import zlib from 'node:zlib'
import { assertPublicUrl, guardedLookup } from './ssrf-guard'

export const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'

export const MAX_BODY_BYTES = 5 * 1024 * 1024
/** A document (PDF, Office, EPUB) is read from a file, not kept as a page: it may be as large as a chat attachment */
export const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024
const DOCUMENT_CONTENT_TYPE = /application\/pdf|wordprocessingml|spreadsheetml|presentationml|application\/epub/i
const DOCUMENT_EXTENSION = /\.(pdf|docx|xlsx|pptx|epub)$/i
const GENERIC_CONTENT_TYPE = /octet-stream/i

/** Whether the response is a document: by its type, or by the extension when the type says nothing */
export function isDocumentResponse(contentType: string, url: string): boolean {
  if (DOCUMENT_CONTENT_TYPE.test(contentType)) return true
  return (!contentType || GENERIC_CONTENT_TYPE.test(contentType)) && DOCUMENT_EXTENSION.test(new URL(url).pathname)
}
const MAX_REDIRECTS = 5
const DOCUMENT_TIMEOUT_MS = 180_000

export interface FetchedPage {
  /** URL after redirects */
  url: string
  status: number
  contentType: string
  body: Buffer
  /** the body was cut at maxBytes */
  truncated: boolean
}

export interface FetchPageOptions {
  signal?: AbortSignal
  timeoutMs?: number
  maxBytes?: number
  /** tests only: let requests reach 127.0.0.1 */
  allowPrivate?: boolean
  /** replaces the headers a page request sends (a picture is asked for with its own Accept and Referer) */
  headers?: Record<string, string>
}

export class HttpStatusError extends Error {
  constructor(
    public status: number,
    public url: string
  ) {
    super(`HTTP ${status} from ${url}`)
    this.name = 'HttpStatusError'
  }
}

/**
 * GET with manual redirects (every hop is checked), a size cap on the decompressed body and an
 * abort signal. Hands back whatever the server sent; decoding and extraction are up to the caller.
 */
export async function fetchPage(rawUrl: string, options: FetchPageOptions = {}): Promise<FetchedPage> {
  const controller = new AbortController()
  const startTimer = (ms: number) =>
    setTimeout(() => controller.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms)
  let timer = startTimer(options.timeoutMs ?? 30_000)
  // a document is large: once it is known to be one, the download gets more time (unless the caller set a limit)
  const allowLongDownload = () => {
    if (options.timeoutMs !== undefined) return
    clearTimeout(timer)
    timer = startTimer(DOCUMENT_TIMEOUT_MS)
  }
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
  try {
    let url = new URL(rawUrl)
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!options.allowPrivate) assertPublicUrl(url)
      const res = await requestOnce(url, signal, options, allowLongDownload)
      if (res.redirect) {
        url = new URL(res.redirect, url)
        continue
      }
      return { ...(res.page as Page), url: url.toString() }
    }
    throw new Error(`Too many redirects (more than ${MAX_REDIRECTS}) from ${rawUrl}`)
  } finally {
    clearTimeout(timer)
  }
}

type Once = { redirect: string; page?: undefined } | { redirect?: undefined; page: Omit<FetchedPage, 'url'> }
type Page = Omit<FetchedPage, 'url'>

function requestOnce(
  url: URL,
  signal: AbortSignal,
  options: FetchPageOptions,
  allowLongDownload: () => void
): Promise<Once> {
  return new Promise<Once>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason ?? new Error('aborted'))
    const lib = url.protocol === 'https:' ? https : http
    const req = lib.request(
      url,
      {
        method: 'GET',
        lookup: options.allowPrivate ? undefined : (guardedLookup as never),
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,text/plain;q=0.8,*/*;q=0.5',
          'Accept-Encoding': 'gzip, deflate, br',
          'Accept-Language': 'en-US,en;q=0.9,ru;q=0.8',
          ...options.headers,
        },
      },
      (res) => {
        const status = res.statusCode ?? 0
        const location = res.headers.location
        if (status >= 300 && status < 400 && location) {
          res.resume()
          return resolve({ redirect: location })
        }
        if (status < 200 || status >= 300) {
          res.resume()
          return reject(new HttpStatusError(status, url.toString()))
        }
        // the size cap depends on what comes: a page is cut early, a document may be large
        const isDocument = isDocumentResponse(String(res.headers['content-type'] || ''), url.toString())
        if (isDocument) allowLongDownload()
        const maxBytes = options.maxBytes ?? (isDocument ? MAX_DOCUMENT_BYTES : MAX_BODY_BYTES)
        const encoding = String(res.headers['content-encoding'] || '').toLowerCase()
        let stream: NodeJS.ReadableStream = res
        if (encoding === 'gzip' || encoding === 'x-gzip') stream = res.pipe(zlib.createGunzip())
        else if (encoding === 'deflate') stream = res.pipe(zlib.createInflate())
        else if (encoding === 'br') stream = res.pipe(zlib.createBrotliDecompress())

        const chunks: Buffer[] = []
        let size = 0
        let truncated = false
        const finish = () =>
          resolve({
            page: {
              status,
              contentType: String(res.headers['content-type'] || ''),
              body: Buffer.concat(chunks as unknown as Uint8Array[]),
              truncated,
            },
          })
        stream.on('data', (chunk: Buffer) => {
          if (truncated) return
          size += chunk.length
          if (size > maxBytes) {
            chunks.push(chunk.subarray(0, chunk.length - (size - maxBytes)))
            truncated = true
            res.destroy()
            finish()
            return
          }
          chunks.push(chunk)
        })
        stream.on('end', () => {
          if (!truncated) finish()
        })
        stream.on('error', (err) => {
          if (!truncated) reject(err)
        })
      }
    )
    const onAbort = () => req.destroy((signal.reason as Error) ?? new Error('aborted'))
    signal.addEventListener('abort', onAbort, { once: true })
    req.on('error', reject)
    req.on('close', () => signal.removeEventListener('abort', onAbort))
    req.end()
  })
}

/** Decode with the charset from the header, then from <meta>, else UTF-8 (BOM wins over all). */
export function decodeBody(body: Buffer, contentType: string): string {
  const bom = body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf
  if (bom) return new TextDecoder('utf-8').decode(body.subarray(3))
  let charset = /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1]
  if (!charset) {
    const head = body.subarray(0, 4096).toString('latin1')
    charset =
      /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1] ||
      /<\?xml[^>]+encoding\s*=\s*["']([\w.:-]+)/i.exec(head)?.[1]
  }
  try {
    return new TextDecoder(charset || 'utf-8').decode(body)
  } catch {
    return new TextDecoder('utf-8').decode(body)
  }
}
