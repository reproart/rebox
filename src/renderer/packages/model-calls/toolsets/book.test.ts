import { beforeEach, describe, expect, it, vi } from 'vitest'

const open = vi.fn()
const find = vi.fn()
const text = vi.fn()
vi.mock('@/packages/books', () => ({
  books: {
    open: (...a: unknown[]) => open(...a),
    find: (...a: unknown[]) => find(...a),
    text: (...a: unknown[]) => text(...a),
  },
}))

const { getBookToolSet } = await import('./book')

const attached = { path: '/b/alice.epub', title: 'Alice', author: 'L. Carroll' }
const info = {
  title: 'Alice',
  author: 'L. Carroll',
  language: 'en',
  cover: '',
  drm: false,
  toc: [
    { level: 1, title: 'One', chapter: 0 },
    { level: 2, title: 'Part', chapter: 0, frag: 'p' },
    { level: 1, title: 'Two', chapter: 1 },
  ],
  chapters: [
    { index: 0, title: 'One', chars: 100 },
    { index: 1, title: 'Two', chars: 200 },
  ],
}
const run = (name: 'book_contents' | 'search_book' | 'read_book', input: unknown) => {
  const tool = getBookToolSet(attached).tools[name] as unknown as {
    execute: (i: unknown, o: unknown) => Promise<unknown>
  }
  return tool.execute(input, {})
}

beforeEach(() => {
  open.mockReset().mockResolvedValue({ id: 'id1', path: attached.path, info })
  find.mockReset()
  text.mockReset()
})

describe('the tools of an attached book', () => {
  it('tell the model which book it is, and what the three tools are for', () => {
    const set = getBookToolSet(attached)
    expect(set.description).toContain('"Alice" by L. Carroll')
    expect(Object.keys(set.tools)).toEqual(['book_contents', 'search_book', 'read_book'])
    expect(set.description).toMatch(/do not answer from memory/i)
  })

  it('give the chapters from 1, with the contents', async () => {
    const res = (await run('book_contents', {})) as { chapters: unknown[]; contents: unknown[]; title: string }
    expect(res.title).toBe('Alice')
    expect(res.chapters).toEqual([
      { chapter: 1, title: 'One', characters: 100 },
      { chapter: 2, title: 'Two', characters: 200 },
    ])
    expect(res.contents).toEqual([
      { level: 1, title: 'One', chapter: 1 },
      { level: 2, title: 'Part', chapter: 1 },
      { level: 1, title: 'Two', chapter: 2 },
    ])
  })

  it('search the book, with the chapter numbered from 1, and say so when only the words were compared', async () => {
    find.mockResolvedValue({
      mode: 'words',
      passages: [
        { chapter: 1, chapterTitle: 'Two', text: 'The Caterpillar spoke.', relevance: null, matchedBy: 'words' },
      ],
    })
    const res = (await run('search_book', { query: 'caterpillar' })) as {
      passages: { chapter: number }[]
      note?: string
    }
    expect(find).toHaveBeenCalledWith('id1', 'caterpillar', 6)
    expect(res.passages[0]).toMatchObject({ chapter: 2, chapterTitle: 'Two', text: 'The Caterpillar spoke.' })
    expect(res.note).toMatch(/words only/)
    find.mockResolvedValue({ mode: 'meaning', passages: [] })
    expect(await run('search_book', { query: 'zebra' })).toMatchObject({ passages: [] })
  })

  it('read a chapter in parts, and refuse a chapter the book does not have', async () => {
    text.mockResolvedValue({ title: 'Two', text: 'Part one…', offset: 0, total: 9000, nextOffset: 6000 })
    const res = await run('read_book', { chapter: 2 })
    expect(text).toHaveBeenCalledWith('id1', 1, 0, 6000)
    expect(res).toEqual({
      chapter: 2,
      title: 'Two',
      text: 'Part one…',
      offset: 0,
      totalCharacters: 9000,
      nextOffset: 6000,
    })
    expect(await run('read_book', { chapter: 3 })).toBe('The book has chapters 1–2.')
  })

  it('say what is wrong when the file is gone', async () => {
    open.mockRejectedValue(new Error("Error invoking remote method 'books:open': Error: ENOENT: no such file"))
    await expect(run('book_contents', {})).rejects.toThrow(/not found any more.*alice\.epub/)
  })
})
