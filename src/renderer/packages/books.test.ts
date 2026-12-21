// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { uiStore } from '@/stores/uiStore'
import { bookCitation, bookNote, bookProgress, bookQuote, highlightsNote } from './books'

describe('bookProgress', () => {
  const chapters = [{ chars: 100 }, { chars: 300 }, { chars: 100 }]

  it('goes by the weight of the chapters', () => {
    expect(bookProgress(chapters, 0, 0)).toBe(0)
    expect(bookProgress(chapters, 1, 0)).toBeCloseTo(0.2)
    expect(bookProgress(chapters, 1, 0.5)).toBeCloseTo(0.5)
    expect(bookProgress(chapters, 2, 1)).toBe(1)
  })

  it('counts the chapters when none has text, and stays within 0–1', () => {
    expect(bookProgress([{ chars: 0 }, { chars: 0 }], 1, 0)).toBe(0.5)
    expect(bookProgress(chapters, 1, 5)).toBeCloseTo(0.8)
    expect(bookProgress([], 0, 0)).toBe(0)
  })
})

describe('the list of books', () => {
  const book = (path: string, over = {}) => ({
    path,
    title: path,
    author: '',
    cover: '',
    chapter: 0,
    at: 0,
    progress: 0,
    openedAt: 1,
    ...over,
  })
  beforeEach(() => uiStore.setState({ recentBooks: [] }))

  it('puts the book last read first, once, with its place', () => {
    uiStore.getState().rememberBook(book('a'))
    uiStore.getState().rememberBook(book('b'))
    uiStore.getState().rememberBook(book('a', { chapter: 4, at: 0.3, progress: 0.4 }))
    expect(uiStore.getState().recentBooks.map((b) => b.path)).toEqual(['a', 'b'])
    expect(uiStore.getState().recentBooks[0]).toMatchObject({ chapter: 4, at: 0.3, progress: 0.4 })
  })

  it('keeps at most 30, and forgets one when asked', () => {
    for (let i = 0; i < 35; i++) uiStore.getState().rememberBook(book(`b${i}`))
    expect(uiStore.getState().recentBooks).toHaveLength(30)
    expect(uiStore.getState().recentBooks[0].path).toBe('b34')
    uiStore.getState().forgetBook('b34')
    expect(uiStore.getState().recentBooks.some((b) => b.path === 'b34')).toBe(false)
  })
})

describe('a passage of a book as a quote or a note', () => {
  const citation = bookCitation({ title: 'Alice', author: 'L. Carroll' }, 5, 'Advice from a Caterpillar')

  it('says where the passage is from', () => {
    expect(citation).toBe('Alice, L. Carroll, chapter 5: Advice from a Caterpillar')
    expect(bookCitation({ title: 'Alice', author: '' }, 2, '')).toBe('Alice, chapter 2')
    expect(bookCitation({ title: ' ', author: '' }, 1, 'One')).toBe('Book, chapter 1: One')
  })

  it('puts a passage in the input box as a quote, the source under it, and room for the question', () => {
    expect(bookQuote('Who are you?\n\n\n\nSaid the Caterpillar.   ', citation)).toBe(
      '> Who are you?\n>\n> Said the Caterpillar.\n>\n> — Alice, L. Carroll, chapter 5: Advice from a Caterpillar\n\n'
    )
  })

  it('keeps a passage as a note: the quote, then the source', () => {
    expect(bookNote('A *wise* line.\nAnother.', citation)).toBe(
      '> A *wise* line.\n> Another.\n\n— Alice, L. Carroll, chapter 5: Advice from a Caterpillar'
    )
  })
})

describe('highlightsNote', () => {
  it('makes one note of the highlights: the book, then the quotes under the chapters they are in, in order', () => {
    const text = highlightsNote(
      { title: 'Alice', author: 'L. Carroll' },
      [{ title: 'One' }, { title: 'Two' }],
      [
        { chapter: 1, text: 'Second chapter words' },
        { chapter: 0, text: 'First words\nin two lines' },
        { chapter: 1, text: 'More from two' },
      ]
    )
    expect(text).toBe(
      '# Alice — L. Carroll\n\n## One\n\n> First words\n> in two lines\n\n## Two\n\n> Second chapter words\n\n> More from two'
    )
  })
})
