/**
 * What the reader of books and documents keeps: highlights, bookmarks and the books that were opened. The checks and the
 * merging used when it moves to the app's storage and when a backup is restored.
 */
import type { BookBookmark, BookHighlight, BookMarks, RecentBook } from '@/stores/uiStore'

/** The most highlights and bookmarks kept for one book */
export const BOOK_MARKS_MAX = 500
/** The most books the list of opened books keeps */
export const RECENT_BOOKS_MAX = 30

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown) => (typeof v === 'string' ? v : '')
const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

const isHighlight = (v: unknown): v is BookHighlight =>
  isObject(v) && typeof v.id === 'string' && typeof v.text === 'string' && typeof v.chapter === 'number'
const isBookmark = (v: unknown): v is BookBookmark =>
  isObject(v) && typeof v.id === 'string' && typeof v.chapter === 'number' && typeof v.at === 'number'

/** By id, the later list winning; the oldest go when there are too many */
function byId<T extends { id: string; createdAt: number }>(...lists: T[][]): T[] {
  const all = new Map<string, T>()
  for (const list of lists) for (const item of list) all.set(item.id, item)
  return [...all.values()].sort((a, b) => number(a.createdAt) - number(b.createdAt)).slice(-BOOK_MARKS_MAX)
}

/** The marks of both, book by book; `incoming` wins for a mark that both have. Broken entries are left out */
export function mergeBookMarks(current: unknown, incoming: unknown): Record<string, BookMarks> {
  const a = isObject(current) ? current : {}
  const b = isObject(incoming) ? incoming : {}
  const out: Record<string, BookMarks> = {}
  for (const path of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const lists = [a[path], b[path]].filter(isObject)
    if (!lists.length) continue
    out[path] = {
      highlights: byId(...lists.map((m) => (Array.isArray(m.highlights) ? m.highlights.filter(isHighlight) : []))).map(
        (h) => ({ ...h, prefix: text(h.prefix), suffix: text(h.suffix) })
      ),
      bookmarks: byId(...lists.map((m) => (Array.isArray(m.bookmarks) ? m.bookmarks.filter(isBookmark) : []))).map(
        (m) => ({ ...m, label: text(m.label) })
      ),
    }
  }
  return out
}

/** The books of both, the one opened last first; for a book in both, the place reached last wins */
export function mergeRecentBooks(current: unknown, incoming: unknown): RecentBook[] {
  const books = new Map<string, RecentBook>()
  for (const list of [current, incoming]) {
    if (!Array.isArray(list)) continue
    for (const v of list) {
      if (!isObject(v) || typeof v.path !== 'string' || !v.path) continue
      const book: RecentBook = {
        path: v.path,
        title: text(v.title) || v.path,
        author: text(v.author),
        cover: text(v.cover),
        chapter: number(v.chapter),
        at: number(v.at),
        progress: number(v.progress),
        openedAt: number(v.openedAt),
      }
      const known = books.get(book.path)
      if (!known || book.openedAt >= known.openedAt) books.set(book.path, book)
    }
  }
  return [...books.values()].sort((a, b) => b.openedAt - a.openedAt).slice(0, RECENT_BOOKS_MAX)
}
