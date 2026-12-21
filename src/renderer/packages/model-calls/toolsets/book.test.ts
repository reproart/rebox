// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const open = vi.fn()
const find = vi.fn()
const text = vi.fn()
const highlights = vi.fn()
vi.mock('@/packages/books', () => ({
  books: {
    open: (...a: unknown[]) => open(...a),
    find: (...a: unknown[]) => find(...a),
    text: (...a: unknown[]) => text(...a),
    highlights: (...a: unknown[]) => highlights(...a),
  },
}))

const { getBookToolSet } = await import('./book')
const { uiStore } = await import('@/stores/uiStore')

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
const run = (
  name: 'book_contents' | 'search_book' | 'read_book' | 'book_highlights',
  input: unknown,
  highlightsOn = true
) => {
  const set = getBookToolSet(
    attached,
    highlightsOn ? { highlights: () => uiStore.getState().bookMarks[attached.path] } : {}
  ).tools as Record<string, unknown>
  const tool = set[name] as unknown as {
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

  describe('book_highlights', () => {
    const mark = (id: string, chapter: number, note?: string) => ({
      id,
      chapter,
      text: `words ${id}`,
      prefix: 'before ',
      suffix: ' after',
      note,
      createdAt: 1,
    })
    beforeEach(() => {
      highlights.mockReset()
      uiStore.setState({
        bookMarks: {
          [attached.path]: {
            highlights: [mark('a', 1, 'why?'), mark('b', 0)],
            bookmarks: [{ id: 'k', chapter: 1, at: 0.5, label: 'the bookmark words', createdAt: 1 }],
          },
        },
      })
    })

    it('is a tool only when the reader let the model see the highlights, and the description says what it is for', () => {
      expect(Object.keys(getBookToolSet(attached).tools)).toEqual(['book_contents', 'search_book', 'read_book'])
      const on = getBookToolSet(attached, { highlights: () => undefined })
      expect(Object.keys(on.tools)).toContain('book_highlights')
      expect(on.description).toMatch(/book_highlights/)
      expect(getBookToolSet(attached).description).not.toMatch(/book_highlights/)
    })

    it('gives the highlights with their surroundings and notes by chapter from 1, and the bookmarks', async () => {
      highlights.mockResolvedValue([
        {
          chapter: 0,
          chapterTitle: 'One',
          passages: [{ text: 'before [[words b]] after', notes: [], count: 1 }],
          lost: 0,
        },
        {
          chapter: 1,
          chapterTitle: 'Two',
          passages: [{ text: 'before [[words a]] after', notes: [{ text: 'words a', note: 'why?' }], count: 1 }],
          lost: 1,
        },
      ])
      const res = (await run('book_highlights', { context_chars: 300 })) as Record<string, unknown>
      // asked of the main process with the anchors of both, and the size of the surroundings
      expect(highlights).toHaveBeenCalledWith(
        'id1',
        expect.arrayContaining([
          expect.objectContaining({ chapter: 1, note: 'why?' }),
          expect.objectContaining({ chapter: 0 }),
        ]),
        300
      )
      expect(res.totalHighlights).toBe(2)
      expect(res.highlights).toEqual([
        { chapter: 1, chapterTitle: 'One', passages: [{ text: 'before [[words b]] after' }] },
        {
          chapter: 2,
          chapterTitle: 'Two',
          passages: [{ text: 'before [[words a]] after', notes: [{ text: 'words a', note: 'why?' }] }],
          notFoundAnymore: 1,
        },
      ])
      expect(res.bookmarks).toEqual([
        { chapter: 2, chapterTitle: 'Two', percentOfChapter: 50, words: 'the bookmark words' },
      ])
    })

    it('can be asked for one chapter, and says so when there is nothing to give', async () => {
      highlights.mockResolvedValue([])
      await run('book_highlights', { chapter: 2 })
      expect(highlights.mock.calls[0][1]).toEqual([expect.objectContaining({ chapter: 1 })])
      uiStore.setState({ bookMarks: {} })
      expect(await run('book_highlights', {})).toEqual({
        highlights: [],
        note: 'The user has not highlighted anything in this book.',
      })
    })
  })
})
