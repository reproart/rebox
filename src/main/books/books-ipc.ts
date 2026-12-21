import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { dialog, ipcMain, nativeImage } from 'electron'
import { buildPassages, type HighlightAnchor, type HighlightPassage } from '../../shared/highlight-context'
import { renderChapter, searchBook } from './chapter-html'
import { getLocalModel, isLocalEmbeddingInstalled } from '../local-embeddings'
import { type Book, type BookInfo, chapterText, openEpub, readEpubMeta } from './epub'
import { openPdfBook } from './pdf-book'
import { scanBooks } from './scan'
import { openZipPath } from './zip-reader'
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

export interface BookHighlightPassages {
  chapter: number
  chapterTitle: string
  passages: HighlightPassage[]
  /** highlights whose words are no longer in the chapter */
  lost: number
}

export interface OpenedBook {
  id: string
  path: string
  info: BookInfo
}

/** Opens a book file; a book that is already open is not read again */
export async function openBookFile(file: string): Promise<OpenedBook> {
  const ext = path.extname(file).toLowerCase()
  if (ext !== '.epub' && ext !== '.pdf') throw new Error('Only EPUB and PDF books can be opened')
  const st = await stat(file)
  if (!st.isFile()) throw new Error('This is not a file')
  if (st.size > MAX_BOOK_BYTES) throw new Error('The book is larger than 200 MB')
  const id = createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 16)
  const known = open.get(id)
  if (known) {
    known.usedAt = Date.now()
    return { id, path: file, info: known.book.info }
  }
  const book = ext === '.pdf' ? await openPdfBook(file, path.basename(file, ext)) : await openEpub(await readFile(file))
  // the cover goes to the list as a small picture, whatever the size it has in the file
  if (book.coverBytes) book.info.cover = coverThumbnail(book.coverBytes.bytes)
  if (!book.info.drm) remember(id, book)
  return { id, path: file, info: book.info }
}

/** A cover made small for a list: 240 px high, a JPEG; '' when the picture cannot be read */
export function coverThumbnail(bytes: Buffer): string {
  const image = nativeImage.createFromBuffer(bytes)
  if (image.isEmpty()) return ''
  const small = image.getSize().height > 240 ? image.resize({ height: 240 }) : image
  return `data:image/jpeg;base64,${small.toJPEG(72).toString('base64')}`
}

export interface BookMeta {
  title: string
  author: string
  /** a small cover (a data address), or '' */
  cover: string
}
const metas = new Map<string, BookMeta>()

/** The details of a book for a list: read from its package file, the cover made small; remembered while the app runs */
export async function bookMeta(file: string): Promise<BookMeta> {
  const ext = path.extname(file).toLowerCase()
  // a PDF is not opened for its details: reading it takes the whole file; its name is its title in the list
  if (ext === '.pdf') return { title: '', author: '', cover: '' }
  if (ext !== '.epub') throw new Error('Only EPUB and PDF books can be opened')
  const st = await stat(file)
  const key = `${file}|${st.size}|${st.mtimeMs}`
  const known = metas.get(key)
  if (known) return known
  const zip = await openZipPath(file)
  try {
    const meta = await readEpubMeta(zip)
    const cover = meta.cover ? coverThumbnail(meta.cover.bytes) : ''
    const made = { title: meta.title, author: meta.author, cover }
    metas.set(key, made)
    if (metas.size > 3000) metas.delete(metas.keys().next().value as string)
    return made
  } finally {
    zip.close()
  }
}

export function registerBookHandlers() {
  ipcMain.handle('books:choose-folder', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'], title: 'Books folder' })
    return result.canceled || result.filePaths.length === 0
      ? { canceled: true }
      : { canceled: false, path: result.filePaths[0] }
  })
  ipcMain.handle('books:scan', (_e, folder: unknown) => {
    if (typeof folder !== 'string' || !folder) throw new Error('No folder')
    return scanBooks(folder)
  })
  ipcMain.handle('books:meta', (_e, file: unknown) => {
    if (typeof file !== 'string' || !file) throw new Error('No file')
    return bookMeta(file)
  })
  ipcMain.handle('books:choose', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      title: 'Open a book',
      filters: [{ name: 'EPUB, PDF', extensions: ['epub', 'pdf'] }],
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
  // for the model: the reader's highlights of a book, each with the text around it (chapters in order)
  ipcMain.handle(
    'books:highlights',
    async (_e, id: unknown, items: unknown, context: unknown): Promise<BookHighlightPassages[]> => {
      const book = get(id)
      const chars = typeof context === 'number' ? Math.min(2000, Math.max(100, Math.trunc(context))) : 600
      const byChapter = new Map<number, HighlightAnchor[]>()
      for (const raw of Array.isArray(items) ? items : []) {
        const h = raw as { chapter?: unknown; text?: unknown; prefix?: unknown; suffix?: unknown; note?: unknown }
        if (typeof h.chapter !== 'number' || typeof h.text !== 'string') continue
        byChapter.set(h.chapter, [
          ...(byChapter.get(h.chapter) ?? []),
          {
            text: h.text,
            prefix: typeof h.prefix === 'string' ? h.prefix : '',
            suffix: typeof h.suffix === 'string' ? h.suffix : '',
            ...(typeof h.note === 'string' && h.note ? { note: h.note } : {}),
          },
        ])
      }
      const out: BookHighlightPassages[] = []
      for (const chapter of [...byChapter.keys()].sort((a, b) => a - b)) {
        if (chapter < 0 || chapter >= book.spine.length) continue
        const { passages, lost } = buildPassages(await chapterText(book, chapter), byChapter.get(chapter) ?? [], chars)
        out.push({ chapter, chapterTitle: book.info.chapters[chapter]?.title ?? '', passages, lost })
      }
      return out
    }
  )
  ipcMain.handle('books:close', (_e, id: unknown) => {
    if (typeof id === 'string') open.delete(id)
  })
}
