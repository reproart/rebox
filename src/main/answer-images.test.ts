import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { proxiedImageUrl, zimImageUrl } from '../shared/answer-images'
import { ImageCache, ImageError, type ImageSources, imageResponse, loadPicture, pictureData } from './answer-images'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rebox-img-'))
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

function sources(
  over: Partial<ImageSources> = {}
): ImageSources & { web: ReturnType<typeof vi.fn>; zim: ReturnType<typeof vi.fn> } {
  return {
    web: vi.fn(async () => ({ type: 'image/png', body: PNG })),
    zim: vi.fn(async () => ({ type: 'image/jpeg', body: PNG })),
    ...over,
  } as never
}

describe('pictures of an answer', () => {
  it('serves a web picture with a policy that lets nothing run', async () => {
    const s = sources()
    const url = proxiedImageUrl('https://example.com/cat.png') as string
    const res = await imageResponse(url, s, null)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(s.web).toHaveBeenCalledWith('https://example.com/cat.png')
  })

  it('serves a picture of a library by book and path', async () => {
    const s = sources()
    const url = proxiedImageUrl(zimImageUrl('wikipedia_en', 'I/heart diagram.png')) as string
    const res = await imageResponse(url, s, null)
    expect(res.status).toBe(200)
    expect(s.zim).toHaveBeenCalledWith('wikipedia_en', 'I/heart diagram.png')
  })

  it('refuses what is not a picture: a page, a script, a download', async () => {
    for (const type of ['text/html', 'application/javascript', 'application/octet-stream', '']) {
      const s = sources({ web: vi.fn(async () => ({ type, body: Buffer.from('<script>x</script>') })) })
      const res = await imageResponse(proxiedImageUrl('https://example.com/x') as string, s, null)
      expect(res.status).toBe(415)
    }
  })

  it('does not take addresses of other schemes or broken ones', async () => {
    const s = sources()
    expect((await imageResponse('rebox-image://web/Zm9v', s, null)).status).toBe(404) // "foo" is no address
    expect((await imageResponse('https://example.com/x.png', s, null)).status).toBe(404)
    expect((await imageResponse('rebox-image://other/abc', s, null)).status).toBe(404)
    expect(s.web).not.toHaveBeenCalled()
  })

  it('passes on the status of a source that refuses (private address, too large)', async () => {
    const s = sources({
      web: vi.fn(async () => {
        throw new ImageError(413, 'The picture is too large')
      }),
    })
    const res = await imageResponse(proxiedImageUrl('https://example.com/big.png') as string, s, null)
    expect(res.status).toBe(413)
    const failed = sources({
      web: vi.fn(async () => {
        throw new Error('getaddrinfo ENOTFOUND')
      }),
    })
    expect((await imageResponse(proxiedImageUrl('https://nowhere.invalid/x.png') as string, failed, null)).status).toBe(
      502
    )
  })

  it('keeps a web picture on the disk and shows it again without the site', async () => {
    const cache = new ImageCache(dir)
    const s = sources()
    const request = { kind: 'web', url: 'https://example.com/cat.png' } as const
    await loadPicture(request, s, cache)
    const offline = sources({
      web: vi.fn(async () => {
        throw new Error('offline')
      }),
    })
    const again = await loadPicture(request, offline, cache)
    expect(again).toEqual({ type: 'image/png', body: PNG })
    expect(offline.web).not.toHaveBeenCalled()
  })

  it('keeps nothing of a refused answer, and does not cache library pictures', async () => {
    const cache = new ImageCache(dir)
    const html = sources({ web: vi.fn(async () => ({ type: 'text/html', body: Buffer.from('x') })) })
    await expect(loadPicture({ kind: 'web', url: 'https://example.com/p' }, html, cache)).rejects.toThrow(
      'Not a picture'
    )
    await loadPicture({ kind: 'zim', book: 'b', path: 'I/a.png' }, sources(), cache)
    expect(await fs.readdir(dir)).toEqual([])
  })

  it('drops the oldest pictures when the cache is over its cap', async () => {
    const cache = new ImageCache(dir, 25)
    const big = { type: 'image/png', body: Buffer.alloc(10, 1) }
    for (const n of [1, 2, 3, 4]) {
      await cache.put(`https://example.com/${n}`, big)
      await new Promise((r) => setTimeout(r, 5))
    }
    await cache.trim()
    expect(await cache.get('https://example.com/1')).toBeNull()
    expect(await cache.get('https://example.com/2')).toBeNull()
    expect(await cache.get('https://example.com/4')).not.toBeNull()
  })

  it('hands a picture over as data to be saved with an answer, within a size', async () => {
    const s = sources()
    expect(await pictureData(zimImageUrl('b', 'I/a.png'), s, null)).toEqual({
      type: 'image/jpeg',
      base64: PNG.toString('base64'),
    })
    expect(await pictureData('file:///etc/passwd', s, null)).toEqual({ error: 'Not a picture address' })
    expect(await pictureData(42, s, null)).toEqual({ error: 'Invalid address' })
    const huge = sources({ web: vi.fn(async () => ({ type: 'image/png', body: Buffer.alloc(3 * 1024 * 1024) })) })
    expect(await pictureData('https://example.com/h.png', huge, null)).toEqual({
      error: 'The picture is too large to embed',
    })
  })
})
