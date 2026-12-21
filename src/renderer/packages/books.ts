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
  chapter: (id: string, index: number) =>
    call<{ html: string; markdown?: string; title: string }>('books:chapter', id, index),
  search: (id: string, query: string) => call<BookHit[]>('books:search', id, query),
  /** the best parts of the book for a question (for the model) */
  find: (id: string, query: string, limit?: number) =>
    call<{
      passages: {
        chapter: number
        chapterTitle: string
        text: string
        relevance: number | null
        matchedBy: 'meaning' | 'words'
      }[]
      mode: 'meaning' | 'words'
    }>('books:find', id, query, limit),
  /** a part of a chapter's text (for the model) */
  text: (id: string, chapter: number, offset?: number, limit?: number) =>
    call<{ title: string; text: string; offset: number; total: number; nextOffset?: number }>(
      'books:text',
      id,
      chapter,
      offset,
      limit
    ),
  chooseFolder: () => call<{ canceled: true } | { canceled: false; path: string }>('books:choose-folder'),
  /** the books of a folder (with those of its folders) */
  scan: (folder: string) =>
    call<{
      files: { path: string; name: string; folder: string; size: number; mtimeMs: number }[]
      truncated: boolean
    }>('books:scan', folder),
  /** the title, the author and a small cover of a book file, for a list */
  meta: (path: string) => call<{ title: string; author: string; cover: string }>('books:meta', path),
  /** the reader's highlights, each with the text around it (for the model) */
  highlights: (
    id: string,
    items: { chapter: number; text: string; prefix: string; suffix: string; note?: string }[],
    context?: number
  ) =>
    call<
      {
        chapter: number
        chapterTitle: string
        passages: { text: string; notes: { text: string; note: string }[]; count: number }[]
        lost: number
      }[]
    >('books:highlights', id, items, context),
  close: (id: string) => call<void>('books:close', id),
}

/** How far in the whole book a place is (0–1), by the weight of the chapters */
export function bookProgress(chapters: { chars: number }[], chapter: number, at: number): number {
  const total = chapters.reduce((n, c) => n + c.chars, 0)
  if (total <= 0) return chapters.length ? chapter / chapters.length : 0
  const before = chapters.slice(0, chapter).reduce((n, c) => n + c.chars, 0)
  return Math.min(1, (before + (chapters[chapter]?.chars ?? 0) * Math.min(1, Math.max(0, at))) / total)
}

/** Where a passage is from, as a line to put under it: «Title», author, chapter N: its title */
export function bookCitation(book: { title: string; author: string }, chapter: number, chapterTitle: string): string {
  const title = book.title.trim() || 'Book'
  const by = book.author.trim() ? `, ${book.author.trim()}` : ''
  const where = chapterTitle.trim() ? `chapter ${chapter}: ${chapterTitle.trim()}` : `chapter ${chapter}`
  return `${title}${by}, ${where}`
}

/** A passage as a quote for the input box (every line behind "> "), the source under it, and a line for the question */
export function bookQuote(passage: string, citation: string): string {
  const lines = passage
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
  return `${lines.join('\n')}\n>\n> — ${citation}\n\n`
}

/** A passage kept as a note: the quote, and its source under it */
export function bookNote(markdown: string, citation: string): string {
  const lines = markdown
    .replace(/\r\n?/g, '\n')
    .trim()
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
  return `${lines.join('\n')}\n\n— ${citation}`
}

/**
 * The highlights of a book as one note: the title, then the passages in the order of the chapters, each as a quote with
 * the chapter it is in
 */
export function highlightsNote(
  book: { title: string; author: string },
  chapters: { title: string }[],
  highlights: { chapter: number; text: string; note?: string }[]
): string {
  const head = `# ${book.title.trim() || 'Book'}${book.author.trim() ? ` — ${book.author.trim()}` : ''}`
  const byChapter = new Map<number, string[]>()
  for (const h of [...highlights].sort((a, b) => a.chapter - b.chapter)) {
    const quote = h.text
      .replace(/\r\n?/g, '\n')
      .trim()
      .split('\n')
      .map((line) => (line ? `> ${line}` : '>'))
      .join('\n')
    byChapter.set(h.chapter, [
      ...(byChapter.get(h.chapter) ?? []),
      h.note?.trim() ? `${quote}\n\n*${h.note.trim()}*` : quote,
    ])
  }
  const parts = [head]
  for (const [chapter, quotes] of byChapter) {
    parts.push(`## ${chapters[chapter]?.title?.trim() || `Chapter ${chapter + 1}`}`, ...quotes)
  }
  return parts.join('\n\n')
}
