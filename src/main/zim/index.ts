import { BrowserWindow, dialog, ipcMain } from 'electron'
import { getLogger } from '../util'
import { cancelKiwixDownload, downloadKiwix, ensureKiwix, getKiwixStatus, stopKiwix, type ZimBook } from './kiwix'
import { formatSections, htmlToSections, parseSearchXml, pickSections, type ZimHit } from './reader'

const log = getLogger('zim')

const SEARCH_RESULTS = 8
const READ_CHARS = 8000

export interface ZimSearchResult {
  book: string
  bookTitle: string
  title: string
  path: string
  snippet: string
}

async function getText(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw new Error(`kiwix-serve answered HTTP ${res.status} for ${new URL(url).pathname}`)
  return await res.text()
}

/** Full-text search in each selected book (title search for books without a full-text index) */
export async function searchZim(files: string[], bookIds: string[], query: string): Promise<ZimSearchResult[]> {
  const { base, books } = await ensureKiwix(files)
  const selected = books.filter((b) => bookIds.length === 0 || bookIds.includes(b.id))
  if (selected.length === 0) throw new Error('None of the selected ZIM books is available')
  const perBook = await Promise.all(
    selected.map(async (book): Promise<ZimHit[]> => {
      const q = encodeURIComponent(query)
      const id = encodeURIComponent(book.id)
      if (book.fullText) {
        return parseSearchXml(
          await getText(`${base}/search?content=${id}&pattern=${q}&format=xml&pageLength=${SEARCH_RESULTS}`)
        ).hits
      }
      const suggestions = JSON.parse(
        await getText(`${base}/suggest?content=${id}&term=${q}&count=${SEARCH_RESULTS}`)
      ) as {
        value: string
        kind: string
        path?: string
      }[]
      return suggestions
        .filter((s) => s.kind === 'path' && s.path)
        .map((s) => ({
          book: book.id,
          title: s.value,
          path: s.path as string,
          snippet: '(title match; this book has no full-text index)',
        }))
    })
  )
  // interleave books so one big book doesn't push the others out
  const out: ZimSearchResult[] = []
  for (let i = 0; out.length < SEARCH_RESULTS * selected.length && perBook.some((hits) => hits[i]); i++) {
    perBook.forEach((hits, b) => {
      const h = hits[i]
      if (h) out.push({ book: h.book, bookTitle: selected[b].title, title: h.title, path: h.path, snippet: h.snippet })
    })
  }
  return out
}

/**
 * An article as text: its outline, then the sections that match `query`, or the section named
 * `section`, or the beginning — at most READ_CHARS characters.
 */
export async function readZim(
  files: string[],
  input: { book: string; path: string; query?: string; section?: string }
): Promise<string> {
  const { base, books } = await ensureKiwix(files)
  const book = books.find((b) => b.id === input.book)
  if (!book) throw new Error(`No ZIM book "${input.book}". Use the book id from zim_search results.`)
  const urlPath = input.path.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')
  const html = await getText(`${base}/content/${encodeURIComponent(book.id)}/${urlPath}`)
  const { title, sections } = htmlToSections(html, { book: book.id, path: input.path })
  const outline = sections.map((s) => s.heading).filter(Boolean)

  let chosen = input.section
    ? sections.filter((s) => s.heading.toLowerCase().includes(input.section?.toLowerCase().trim() ?? ''))
    : []
  let how = input.section ? `section "${input.section}"` : ''
  if (chosen.length === 0 && input.query) {
    chosen = pickSections(sections, input.query, READ_CHARS)
    how = chosen.length ? `sections matching "${input.query}"` : ''
  }
  if (chosen.length === 0) {
    how = 'beginning'
    let used = 0
    for (const s of sections) {
      if (used > 0 && used + s.heading.length + s.text.length > READ_CHARS) break
      chosen.push(s)
      used += s.heading.length + s.text.length
    }
  }
  let body = formatSections(chosen)
  if (body.length > READ_CHARS) body = `${body.slice(0, READ_CHARS)}…`
  const shownAll = chosen.length === sections.length && !body.endsWith('…')
  const header = [`# ${title || input.path}`, `(${book.title}; book: ${book.id}; path: ${input.path})`]
  if (outline.length > 1) header.push(`Sections: ${outline.slice(0, 80).join(' · ')}`)
  header.push(`Showing: ${shownAll ? 'the whole article' : how}`)
  const footer = shownAll
    ? ''
    : '\n\n[Only part of the article is shown. Call zim_read with section="<heading>" for another section.]'
  return `${header.join('\n')}\n\n${body}${footer}`
}

export function registerZimHandlers() {
  ipcMain.handle('zim:status', async (_e, files: string[]) => {
    const kiwix = await getKiwixStatus()
    let books: ZimBook[] = []
    let error: string | undefined
    if (kiwix.state === 'installed' && files.length > 0) {
      try {
        books = (await ensureKiwix(files)).books
      } catch (err) {
        error = err instanceof Error ? err.message : String(err)
      }
    }
    return { kiwix, books, error }
  })
  ipcMain.handle('zim:download', () => {
    void downloadKiwix() // runs in the background; the renderer polls zim:status
  })
  ipcMain.handle('zim:cancel', () => cancelKiwixDownload())
  ipcMain.handle('zim:choose-files', async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const options = {
      title: 'ZIM files',
      properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[],
      filters: [{ name: 'ZIM', extensions: ['zim'] }],
    }
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    return result.canceled ? [] : result.filePaths
  })
  ipcMain.handle('zim:search', async (_e, p: { files: string[]; books: string[]; query: string }) => {
    try {
      return { results: await searchZim(p.files, p.books, p.query) }
    } catch (err) {
      log.error('zim search failed', err)
      return { error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle(
    'zim:read',
    async (_e, p: { files: string[]; book: string; path: string; query?: string; section?: string }) => {
      try {
        return { text: await readZim(p.files, p) }
      } catch (err) {
        log.error('zim read failed', err)
        return { error: err instanceof Error ? err.message : String(err) }
      }
    }
  )
}

export { stopKiwix }
