// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readEpubMeta } from './epub'
import { scanBooks } from './scan'
import { epub3, PIXEL } from './test-epub'
import { openZipBuffer, openZipPath } from './zip-reader'

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'rebox-books-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('scanBooks', () => {
  it('lists the EPUB and PDF files of a folder and of its folders, by name, without hidden ones or other files', async () => {
    await mkdir(path.join(dir, 'Fiction'))
    await mkdir(path.join(dir, '.hidden'))
    await mkdir(path.join(dir, 'node_modules'))
    await writeFile(path.join(dir, 'b-book.epub'), 'x')
    await writeFile(path.join(dir, 'Fiction', 'a-book.EPUB'), 'x')
    await writeFile(path.join(dir, 'notes.txt'), 'x')
    await writeFile(path.join(dir, 'paper.pdf'), 'x')
    await writeFile(path.join(dir, 'doc.docx'), 'x')
    await writeFile(path.join(dir, '.hidden', 'secret.epub'), 'x')
    await writeFile(path.join(dir, 'node_modules', 'dep.epub'), 'x')
    await writeFile(path.join(dir, '~lock.epub'), 'x')
    const { files, truncated } = await scanBooks(dir)
    expect(truncated).toBe(false)
    expect(files.map((f) => [f.name, f.folder])).toEqual([
      ['a-book', 'Fiction'],
      ['b-book', ''],
      ['paper', ''],
    ])
    expect(files[0].path).toBe(path.join(dir, 'Fiction', 'a-book.EPUB'))
    expect(files[0].size).toBe(1)
  })

  it('refuses what is not a folder', async () => {
    await writeFile(path.join(dir, 'x.epub'), 'x')
    await expect(scanBooks(path.join(dir, 'x.epub'))).rejects.toThrow(/not a folder/)
    await expect(scanBooks(path.join(dir, 'missing'))).rejects.toThrow()
  })
})

describe('readEpubMeta', () => {
  it('reads the title, the author and the cover from the package file, in memory or from a file on the disk', async () => {
    const book = epub3()
    const fromMemory = await readEpubMeta(await openZipBuffer(book))
    expect(fromMemory).toMatchObject({ title: 'The Test Book', author: 'A. Writer' })
    expect(fromMemory.cover?.type).toBe('image/png')
    expect(Buffer.compare(fromMemory.cover?.bytes as never, PIXEL as never)).toBe(0)

    const file = path.join(dir, 'test.epub')
    await writeFile(file, book as unknown as Uint8Array)
    const zip = await openZipPath(file)
    try {
      expect(await readEpubMeta(zip)).toMatchObject({ title: 'The Test Book', author: 'A. Writer' })
    } finally {
      zip.close()
    }
  })

  it('refuses what is not a book', async () => {
    const file = path.join(dir, 'broken.epub')
    await writeFile(file, 'not a zip')
    await expect(openZipPath(file)).rejects.toThrow()
  })
})
