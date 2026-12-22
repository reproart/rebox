// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { uiStore } from '@/stores/uiStore'
import { BOOK_MARKS_MAX } from './reading-data'

const highlight = (id: string) => ({ id, chapter: 1, text: id, prefix: '', suffix: '', createdAt: 1 })
const bookmark = (id: string) => ({ id, chapter: 2, at: 0.5, label: id, createdAt: 1 })

describe('the highlights and bookmarks of a book', () => {
  beforeEach(() => uiStore.setState({ bookMarks: {} }))

  it('are kept for each book by its path, and taken away one by one', () => {
    const s = () => uiStore.getState()
    s().addBookHighlight('/a.epub', highlight('h1'))
    s().addBookHighlight('/a.epub', highlight('h2'))
    s().addBookBookmark('/a.epub', bookmark('b1'))
    s().addBookHighlight('/b.epub', highlight('h3'))
    expect(s().bookMarks['/a.epub'].highlights.map((h) => h.id)).toEqual(['h1', 'h2'])
    expect(s().bookMarks['/a.epub'].bookmarks.map((b) => b.id)).toEqual(['b1'])
    expect(s().bookMarks['/b.epub'].highlights.map((h) => h.id)).toEqual(['h3'])
    s().removeBookHighlight('/a.epub', 'h1')
    s().removeBookBookmark('/a.epub', 'b1')
    expect(s().bookMarks['/a.epub']).toEqual({ highlights: [highlight('h2')], bookmarks: [] })
    // taking away what is not there changes nothing
    s().removeBookHighlight('/none.epub', 'x')
    expect(s().bookMarks['/none.epub']).toBeUndefined()
  })

  it('are kept at most 500 for a book, the newest', () => {
    for (let i = 0; i < BOOK_MARKS_MAX + 5; i++) uiStore.getState().addBookHighlight('/a.epub', highlight(`h${i}`))
    const list = uiStore.getState().bookMarks['/a.epub'].highlights
    expect(list).toHaveLength(BOOK_MARKS_MAX)
    expect(list[list.length - 1].id).toBe(`h${BOOK_MARKS_MAX + 4}`)
  })
})
