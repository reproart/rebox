import path from 'node:path'
import { app, ipcMain, protocol } from 'electron'
import { IMAGE_SCHEME } from '../shared/answer-images'
import { ImageCache, ImageError, type ImageSources, imageResponse, MAX_IMAGE_BYTES, pictureData } from './answer-images'
import { getSettings } from './store-node'
import { getLogger } from './util'
import { fetchPage } from './web-fetch/fetch-page'
import { ensureKiwix } from './zim/kiwix'

const log = getLogger('answer-images')
const FETCH_TIMEOUT_MS = 20_000

const liveSources: ImageSources = {
  async web(url) {
    const origin = new URL(url).origin
    const page = await fetchPage(url, {
      timeoutMs: FETCH_TIMEOUT_MS,
      maxBytes: MAX_IMAGE_BYTES,
      // sites that guard their pictures want the picture's own site as the referrer
      headers: { Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8', Referer: `${origin}/` },
    })
    if (page.truncated) throw new ImageError(413, 'The picture is too large')
    return { type: page.contentType.split(';')[0].trim().toLowerCase(), body: page.body }
  },
  async zim(book, pathInBook) {
    const files = getSettings().zimLibrary?.files ?? []
    if (files.length === 0) throw new ImageError(404, 'No offline library is set up')
    const { base, books } = await ensureKiwix(files)
    if (!books.some((b) => b.id === book)) throw new ImageError(404, `No library "${book}"`)
    const urlPath = pathInBook.split('/').map(encodeURIComponent).join('/')
    const res = await fetch(`${base}/content/${encodeURIComponent(book)}/${urlPath}`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!res.ok) throw new ImageError(res.status === 404 ? 404 : 502, `The library answered ${res.status}`)
    const body = Buffer.from(await res.arrayBuffer())
    if (body.length > MAX_IMAGE_BYTES) throw new ImageError(413, 'The picture is too large')
    return { type: (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase(), body }
  },
}

/** When the app is ready */
export function registerImageProtocol() {
  const cache = new ImageCache(path.join(app.getPath('userData'), 'image-cache'))
  protocol.handle(IMAGE_SCHEME, async (request) => {
    const response = await imageResponse(request.url, liveSources, cache)
    if (!response.ok) log.info(`picture not shown (${response.status})`)
    return response
  })
  ipcMain.handle('image:data', (_event, src: unknown) => pictureData(src, liveSources, cache))
}
