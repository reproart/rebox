import type { BookHit } from '../../main/books/chapter-html'
import type { BookInfo } from '../../main/books/epub'

/** An EPUB book opened in the main process (see src/main/books): the page asks for one chapter at a time */
export type { BookHit, BookInfo }

export interface OpenedBook {
  id: string
  path: string
  info: BookInfo
}

const call = <T>(channel: string, ...args: unknown[]) => window.electronAPI.invoke(channel, ...args) as Promise<T>

export const books = {
  choose: () => call<{ canceled: true } | { canceled: false; path: string }>('books:choose'),
  open: (path: string) => call<OpenedBook>('books:open', path),
  chapter: (id: string, index: number) => call<{ html: string; title: string }>('books:chapter', id, index),
  search: (id: string, query: string) => call<BookHit[]>('books:search', id, query),
  close: (id: string) => call<void>('books:close', id),
}

/** How far in the whole book a place is (0–1), by the weight of the chapters */
export function bookProgress(chapters: { chars: number }[], chapter: number, at: number): number {
  const total = chapters.reduce((n, c) => n + c.chars, 0)
  if (total <= 0) return chapters.length ? chapter / chapters.length : 0
  const before = chapters.slice(0, chapter).reduce((n, c) => n + c.chars, 0)
  return Math.min(1, (before + (chapters[chapter]?.chars ?? 0) * Math.min(1, Math.max(0, at))) / total)
}
