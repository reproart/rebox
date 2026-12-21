import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { dialog, ipcMain } from 'electron'
import { renderChapter, searchBook } from './chapter-html'
import { getLocalModel, isLocalEmbeddingInstalled } from '../local-embeddings'
import { type Book, type BookInfo, openEpub } from './epub'
import { type Encoder, readChapter, searchPassages } from './search-index'

/** The biggest book file that is opened */
const MAX_BOOK_BYTES = 200 * 1024 * 1024
/** Books held open at once: the last read ones */
const MAX_OPEN = 3

interface Open {
  id: string
  book: Book
  usedAt: number
}
const open = new Map<string, Open>()

function remember(id: string, book: Book) {
  open.set(id, { id, book, usedAt: Date.now() })
  while (open.size > MAX_OPEN) {
    const oldest = [...open.values()].sort((a, b) => a.usedAt - b.usedAt)[0]
    open.delete(oldest.id)
  }
}

function get(id: unknown): Book {
  const entry = typeof id === 'string' ? open.get(id) : undefined
  if (!entry) throw new Error('The book is not open. Open it again.')
  entry.usedAt = Date.now()
  return entry.book
}

/** The embedding model, or null when it is not installed (the search then compares words only) */
async function encoder(): Promise<Encoder | null> {
  if (!(await isLocalEmbeddingInstalled())) return null
  try {
    const model = await getLocalModel()
    return (text) => model.encode(text)
  } catch {
    return null
  }
}

export interface OpenedBook {
  id: string
  path: string
  info: BookInfo
}

/** Opens a book file; a book that is already open is not read again */
export async function openBookFile(file: string): Promise<OpenedBook> {
  if (path.extname(file).toLowerCase() !== '.epub') throw new Error('Only EPUB books can be opened')
  const st = await stat(file)
  if (!st.isFile()) throw new Error('This is not a file')
  if (st.size > MAX_BOOK_BYTES) throw new Error('The book is larger than 200 MB')
  const id = createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 16)
  const known = open.get(id)
  if (known) {
    known.usedAt = Date.now()
    return { id, path: file, info: known.book.info }
  }
  const book = await openEpub(await readFile(file))
  if (!book.info.drm) remember(id, book)
  return { id, path: file, info: book.info }
}

export function registerBookHandlers() {
  ipcMain.handle('books:choose', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      title: 'Open a book',
      filters: [{ name: 'EPUB', extensions: ['epub'] }],
    })
    return result.canceled || result.filePaths.length === 0
      ? { canceled: true }
      : { canceled: false, path: result.filePaths[0] }
  })
  ipcMain.handle('books:open', (_e, file: unknown) => {
    if (typeof file !== 'string' || !file) throw new Error('No file')
    return openBookFile(file)
  })
  ipcMain.handle('books:chapter', (_e, id: unknown, index: unknown) => {
    const book = get(id)
    const n = typeof index === 'number' ? Math.trunc(index) : -1
    if (n < 0 || n >= book.spine.length) throw new Error('No such chapter')
    return renderChapter(book, n)
  })
  ipcMain.handle('books:search', (_e, id: unknown, query: unknown) =>
    searchBook(get(id), typeof query === 'string' ? query.slice(0, 200) : '')
  )
  // for the model: the best parts of the book for a question, and a chapter to read
  ipcMain.handle('books:find', async (_e, id: unknown, query: unknown, limit: unknown) =>
    searchPassages(
      get(id),
      typeof query === 'string' ? query.slice(0, 500) : '',
      typeof limit === 'number' ? Math.min(12, Math.max(1, Math.trunc(limit))) : 6,
      await encoder()
    )
  )
  ipcMain.handle('books:text', (_e, id: unknown, chapter: unknown, offset: unknown, limit: unknown) => {
    const book = get(id)
    const n = typeof chapter === 'number' ? Math.trunc(chapter) : -1
    if (n < 0 || n >= book.spine.length) throw new Error('No such chapter')
    return readChapter(
      book,
      n,
      typeof offset === 'number' ? offset : 0,
      typeof limit === 'number' ? Math.min(20_000, Math.max(500, Math.trunc(limit))) : 6000
    )
  })
  ipcMain.handle('books:close', (_e, id: unknown) => {
    if (typeof id === 'string') open.delete(id)
  })
}
