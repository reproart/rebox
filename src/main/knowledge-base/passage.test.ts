import { mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  row: undefined as undefined | Record<string, unknown>,
  corpus: [] as unknown[],
  openPath: vi.fn(async () => ''),
  show: vi.fn(),
}))
vi.mock('electron', () => ({ shell: { openPath: h.openPath, showItemInFolder: h.show } }))
vi.mock('./db', () => ({ getDatabase: () => ({ execute: async () => ({ rows: h.row ? [h.row] : [] }) }) }))
vi.mock('./file-loaders', () => ({ loadCorpus: async () => ({ corpus: h.corpus }) }))

import { openKbFile, passageOf, readPassage } from './passage'

const piece = (fileId: number, chunkIndex: number, text: string) => ({ fileId, filename: 'a.md', chunkIndex, text })
const corpus = [piece(1, 2, 'two'), piece(1, 0, 'zero'), piece(1, 1, 'one'), piece(2, 1, 'other'), piece(1, 3, 'three')]

beforeEach(() => {
  h.row = undefined
  h.openPath.mockClear()
  h.show.mockClear()
})

describe('a passage in its document', () => {
  it('comes with what stands before and after it', () => {
    expect(passageOf(corpus, 1, [1, 2])).toEqual({ text: 'one\n\ntwo', before: 'zero', after: 'three' })
    expect(passageOf(corpus, 1, [0])).toEqual({ text: 'zero', before: '', after: 'one' })
  })
  it('is empty when the document has no such piece any more', () => {
    expect(passageOf(corpus, 1, [3, 4]).text).toBe('')
    expect(passageOf(corpus, 1, []).text).toBe('')
    expect(passageOf(corpus, 9, [0]).text).toBe('')
  })
  it('has only a little of a long neighbour, cut between words', () => {
    const long = 'word '.repeat(400).trim()
    const { before, after } = passageOf([piece(1, 0, long), piece(1, 1, 'x'), piece(1, 2, long)], 1, [1])
    expect(before.length).toBeLessThan(620)
    expect(before).toMatch(/^…word .*word$/)
    expect(after).toMatch(/^word .*word…$/)
  })
  it('is null when the document is in no base', async () => {
    expect(await readPassage(1, [0])).toBeNull()
    expect(await readPassage(Number.NaN, [0])).toBeNull()
  })
})

describe('opening the file of a base', () => {
  it('opens a document, shows anything else in its folder, and says when it is gone', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'passage-'))
    const row = (name: string) => ({ kb_id: 1, name: 'Papers', filepath: path.join(dir, name) })
    await writeFile(path.join(dir, 'a.pdf'), 'x')
    await writeFile(path.join(dir, 'a.exe'), 'x')
    h.row = row('a.pdf')
    h.corpus = corpus
    expect(await openKbFile(1)).toEqual({})
    expect(h.openPath).toHaveBeenCalledWith(path.join(dir, 'a.pdf'))
    expect(await readPassage(1, [1])).toMatchObject({ base: 'Papers', text: 'one', canOpen: true })
    h.row = row('a.exe')
    await openKbFile(1)
    expect(h.openPath).toHaveBeenCalledTimes(1)
    expect(h.show).toHaveBeenCalledTimes(1)
    h.row = row('gone.pdf')
    expect(await openKbFile(1)).toEqual({ error: 'not_found' })
    expect(await readPassage(1, [1])).toMatchObject({ canOpen: false })
  })
})
