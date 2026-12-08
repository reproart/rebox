import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hashFile, openPageCache, pruneOcrCache, setOcrCacheDir } from './ocr-cache'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'rebox-ocr-cache-test-'))
  setOcrCacheDir(path.join(dir, 'cache'))
})
afterEach(async () => {
  setOcrCacheDir(null)
  await rm(dir, { recursive: true, force: true })
})

describe('page cache', () => {
  it('keeps a page (also an empty one) per file content and model', async () => {
    const pdf = path.join(dir, 'a.pdf')
    await writeFile(pdf, 'content A')
    const cache = await openPageCache(pdf, { name: 'p', modelId: 'm' })
    expect(await cache?.get(1)).toBeUndefined()
    await cache?.set(1, 'text')
    await cache?.set(2, '')
    expect(await cache?.get(1)).toBe('text')
    expect(await cache?.get(2)).toBe('')

    expect(await (await openPageCache(pdf, { name: 'p', modelId: 'other' }))?.get(1)).toBeUndefined()
    const same = path.join(dir, 'renamed.pdf')
    await writeFile(same, 'content A')
    expect(await (await openPageCache(same, { name: 'p', modelId: 'm' }))?.get(1)).toBe('text')
    await writeFile(same, 'content B')
    expect(await (await openPageCache(same, { name: 'p', modelId: 'm' }))?.get(1)).toBeUndefined()
  })

  it('is off without a folder or a model id', async () => {
    const pdf = path.join(dir, 'a.pdf')
    await writeFile(pdf, 'x')
    expect(await openPageCache(pdf, { name: 'p' })).toBeNull()
    setOcrCacheDir(null)
    expect(await openPageCache(pdf, { modelId: 'm' })).toBeNull()
  })

  it('hashes the content, not the name', async () => {
    const a = path.join(dir, 'a')
    const b = path.join(dir, 'b')
    await writeFile(a, 'same')
    await writeFile(b, 'same')
    expect(await hashFile(a)).toBe(await hashFile(b))
  })
})

describe('pruning', () => {
  async function entry(name: string, bytes: number, ageDays: number) {
    const p = path.join(dir, 'cache', name)
    await mkdir(path.join(p, 'm'), { recursive: true })
    await writeFile(path.join(p, 'm', '1.txt'), 'x'.repeat(bytes))
    const when = new Date(Date.now() - ageDays * 24 * 3600 * 1000)
    await utimes(p, when, when)
  }

  it('removes what was not used for a month', async () => {
    await entry('old', 10, 40)
    await entry('new', 10, 1)
    await pruneOcrCache(path.join(dir, 'cache'))
    expect(await readdir(path.join(dir, 'cache'))).toEqual(['new'])
  })

  it('removes the least recently used while over the size', async () => {
    await entry('a', 100, 3)
    await entry('b', 100, 2)
    await entry('c', 100, 1)
    await pruneOcrCache(path.join(dir, 'cache'), Date.now(), 250)
    expect((await readdir(path.join(dir, 'cache'))).sort()).toEqual(['b', 'c'])
  })
})
