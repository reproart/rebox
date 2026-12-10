import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  IMAGE_SCHEME,
  type ImageRequest,
  isImageType,
  parseImageRequest,
  parseZimImageUrl,
} from '../shared/answer-images'

/**
 * Pictures in a model's answer (see src/shared/answer-images.ts) are fetched here and handed to the window from
 * the app's own scheme, so that the window never asks a web server itself. What that gives:
 *  - a web address is checked like a page's (no addresses of the user's own network or machine), with a cap on
 *    the size, and only something that is a picture is passed on (no page, script or download);
 *  - no cookies of the user's go to the site, and the window's address is not sent as a referrer;
 *  - a picture that was shown is kept on the disk (up to a cap), so that the chat still shows it offline and
 *    after the link has gone;
 *  - the pictures of an offline library are read from it on demand, whatever port its server has today.
 */

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const CACHE_MAX_BYTES = 200 * 1024 * 1024
const CACHE_TRIM_EVERY = 20
/** What the answer carries: nothing in it may run or load anything */
const IMAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox"

export interface Picture {
  type: string
  body: Buffer
}

/** Pictures kept on the disk, the oldest dropped when there are too many */
export class ImageCache {
  private puts = 0
  constructor(
    private dir: string,
    private maxBytes = CACHE_MAX_BYTES
  ) {}

  private key(url: string) {
    return createHash('sha256').update(url).digest('hex')
  }

  async get(url: string): Promise<Picture | null> {
    const key = this.key(url)
    try {
      const [body, type] = await Promise.all([
        fs.readFile(path.join(this.dir, `${key}.img`)),
        fs.readFile(path.join(this.dir, `${key}.type`), 'utf8'),
      ])
      return { type, body }
    } catch {
      return null
    }
  }

  async put(url: string, picture: Picture): Promise<void> {
    const key = this.key(url)
    try {
      await fs.mkdir(this.dir, { recursive: true })
      await fs.writeFile(path.join(this.dir, `${key}.img`), picture.body as unknown as Uint8Array)
      await fs.writeFile(path.join(this.dir, `${key}.type`), picture.type)
      if (++this.puts % CACHE_TRIM_EVERY === 0) await this.trim()
    } catch (err) {
      // a picture that is not kept is only fetched again
      void err
    }
  }

  async trim(): Promise<void> {
    const names = (await fs.readdir(this.dir).catch(() => [])).filter((n) => n.endsWith('.img'))
    const files = (
      await Promise.all(
        names.map(async (name) => {
          const stat = await fs.stat(path.join(this.dir, name)).catch(() => null)
          return stat ? { name, size: stat.size, at: stat.mtimeMs } : null
        })
      )
    ).filter((f): f is { name: string; size: number; at: number } => f !== null)
    let total = files.reduce((n, f) => n + f.size, 0)
    for (const f of files.sort((a, b) => a.at - b.at)) {
      if (total <= this.maxBytes) break
      await fs.rm(path.join(this.dir, f.name), { force: true })
      await fs.rm(path.join(this.dir, f.name.replace(/\.img$/, '.type')), { force: true })
      total -= f.size
    }
  }
}

/** Where pictures come from; replaced in tests */
export interface ImageSources {
  web(url: string): Promise<Picture>
  zim(book: string, path: string): Promise<Picture>
}

export class ImageError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}

/** The picture an address asks for, from the cache or its source; throws an ImageError for what may not be shown */
export async function loadPicture(
  request: ImageRequest,
  sources: ImageSources,
  cache: ImageCache | null
): Promise<Picture> {
  const cacheKey = request.kind === 'web' ? request.url : null
  if (cacheKey && cache) {
    const kept = await cache.get(cacheKey)
    if (kept) return kept
  }
  const picture =
    request.kind === 'web' ? await sources.web(request.url) : await sources.zim(request.book, request.path)
  if (!isImageType(picture.type)) throw new ImageError(415, 'Not a picture')
  if (cacheKey && cache) await cache.put(cacheKey, picture)
  return picture
}

function failure(err: unknown): Response {
  const status = err instanceof ImageError ? err.status : 502
  return new Response(err instanceof Error ? err.message : 'Failed', {
    status,
    headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' },
  })
}

/** The answer for an address of the scheme */
export async function imageResponse(
  address: string,
  sources: ImageSources,
  cache: ImageCache | null
): Promise<Response> {
  const request = parseImageRequest(address)
  if (!request) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } })
  try {
    const picture = await loadPicture(request, sources, cache)
    return new Response(picture.body as unknown as BodyInit, {
      headers: {
        'content-type': picture.type,
        'content-security-policy': IMAGE_CSP,
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, max-age=3600',
      },
    })
  } catch (err) {
    return failure(err)
  }
}

const MAX_SAVED_BYTES = 2 * 1024 * 1024

/** A picture of an answer as data, to be put into a file that is saved ({error} for what cannot) */
export async function pictureData(
  src: unknown,
  sources: ImageSources,
  cache: ImageCache | null
): Promise<{ type: string; base64: string } | { error: string }> {
  if (typeof src !== 'string') return { error: 'Invalid address' }
  const zim = parseZimImageUrl(src)
  let request: ImageRequest | null = null
  if (zim) request = { kind: 'zim', ...zim }
  else if (/^https?:\/\//i.test(src)) request = { kind: 'web', url: new URL(src).href }
  if (!request) return { error: 'Not a picture address' }
  try {
    const picture = await loadPicture(request, sources, cache)
    if (picture.body.length > MAX_SAVED_BYTES) return { error: 'The picture is too large to embed' }
    return { type: picture.type, base64: picture.body.toString('base64') }
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed' }
  }
}
