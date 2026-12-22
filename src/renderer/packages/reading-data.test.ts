import { describe, expect, it } from 'vitest'
import { BOOK_MARKS_MAX, mergeBookMarks, mergeRecentBooks } from './reading-data'

const highlight = (id: string, createdAt = 1) => ({ id, chapter: 1, text: id, prefix: '', suffix: '', createdAt })
const book = (path: string, openedAt: number, at = 0) => ({
  path,
  title: path,
  author: '',
  cover: '',
  chapter: 0,
  at,
  progress: 0,
  openedAt,
})

describe('merging highlights and bookmarks', () => {
  it('keeps what either side has, the incoming mark winning', () => {
    const merged = mergeBookMarks(
      { '/a': { highlights: [highlight('1'), highlight('2', 2)], bookmarks: [] } },
      {
        '/a': { highlights: [{ ...highlight('2', 2), note: 'from the file' }, highlight('3', 3)], bookmarks: [] },
        '/b': { highlights: [], bookmarks: [{ id: 'm', chapter: 0, at: 0.5, label: 'x', createdAt: 1 }] },
      }
    )
    expect(merged['/a'].highlights.map((h) => h.id)).toEqual(['1', '2', '3'])
    expect(merged['/a'].highlights[1].note).toBe('from the file')
    expect(merged['/b'].bookmarks).toHaveLength(1)
  })

  it('leaves broken entries out and holds the limit', () => {
    const many = Array.from({ length: BOOK_MARKS_MAX + 5 }, (_, i) => highlight(String(i), i))
    const merged = mergeBookMarks(null, { '/a': { highlights: [...many, null, { id: 'no text' }] }, '/b': 'junk' })
    expect(merged['/a'].highlights).toHaveLength(BOOK_MARKS_MAX)
    expect(merged['/a'].highlights[0].id).toBe('5')
    expect(merged['/a'].bookmarks).toEqual([])
    expect(merged['/b']).toBeUndefined()
  })
})

describe('merging the opened books', () => {
  it('takes the place reached last, the book opened last first', () => {
    const merged = mergeRecentBooks([book('/a', 5, 0.9), book('/b', 1)], [book('/a', 2, 0.1), book('/c', 9), {}])
    expect(merged.map((b) => b.path)).toEqual(['/c', '/a', '/b'])
    expect(merged[1].at).toBe(0.9)
  })
})
