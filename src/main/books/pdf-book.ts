import { parsePdfToMarkdown } from '../pdf'
import type { Book, BookChapterInfo, BookTocEntry } from './epub'

/**
 * A PDF read as a book: its text comes out of the PDF parser as Markdown (headings, paragraphs, tables, a `[page N]` mark
 * where each page begins), and is cut into chapters at its headings (or into groups of pages when it has none). The pages
 * as pictures are not shown: this is a reading view of the text, with the same tools as an EPUB (contents, search,
 * highlights, the model's tools).
 */

export interface PdfChapter {
  title: string
  markdown: string
}

const PAGE_MARK = /^\[page (\d+)\]\s*$/
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/
/** A chapter longer than this is cut at page marks, so that one chapter is not a whole book in one page */
const CHAPTER_MAX_CHARS = 80_000
const PAGES_PER_GROUP = 10

interface Heading {
  line: number
  level: number
  text: string
}

function headingsOf(lines: string[]): Heading[] {
  const out: Heading[] = []
  let fence = ''
  lines.forEach((line, i) => {
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (mark && mark[0] === fence[0]) fence = ''
      return
    }
    if (mark) {
      fence = mark
      return
    }
    const m = HEADING.exec(line)
    if (m) out.push({ line: i, level: m[1].length, text: m[2].replace(/[*_`]/g, '').trim() })
  })
  return out
}

/** A chapter too long is cut into parts at page marks, none much over the limit when the pages allow it */
function cutLong(chapter: PdfChapter): PdfChapter[] {
  if (chapter.markdown.length <= CHAPTER_MAX_CHARS) return [chapter]
  const lines = chapter.markdown.split('\n')
  const parts: string[][] = [[]]
  let size = 0
  for (const line of lines) {
    if (PAGE_MARK.test(line) && size > CHAPTER_MAX_CHARS * 0.6) {
      parts.push([])
      size = 0
    }
    parts[parts.length - 1].push(line)
    size += line.length + 1
  }
  return parts.map((p, i) => ({
    title: i === 0 ? chapter.title : `${chapter.title} (${i + 1})`,
    markdown: p.join('\n').trim(),
  }))
}

/** The chapters of a PDF's Markdown, and its contents (the headings, with the chapter each is in) */
export function splitPdf(markdown: string): { chapters: PdfChapter[]; toc: BookTocEntry[] } {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const headings = headingsOf(lines)
  // the chapters begin at the headings of the highest level that gives at least three of them
  let splitLevel = 0
  for (let level = 1; level <= 3; level++) {
    const count = headings.filter((h) => h.level <= level).length
    if (count >= 3 && count <= 400) {
      splitLevel = level
      break
    }
  }
  let chapters: PdfChapter[] = []
  if (splitLevel > 0) {
    const starts = headings.filter((h) => h.level <= splitLevel)
    const first = starts[0].line
    const front = lines.slice(0, first).join('\n').trim()
    if (front.replace(/\[page \d+\]/g, '').trim()) chapters.push({ title: 'Start', markdown: front })
    starts.forEach((h, i) => {
      const end = i + 1 < starts.length ? starts[i + 1].line : lines.length
      chapters.push({ title: h.text, markdown: lines.slice(h.line, end).join('\n').trim() })
    })
  } else {
    // no headings to cut at: groups of pages
    const pageLines = lines.map((_, i) => i).filter((i) => PAGE_MARK.test(lines[i]))
    if (pageLines.length <= PAGES_PER_GROUP) {
      chapters = [{ title: 'Text', markdown: markdown.trim() }]
    } else {
      for (let i = 0; i < pageLines.length; i += PAGES_PER_GROUP) {
        const from = pageLines[i]
        const to = i + PAGES_PER_GROUP < pageLines.length ? pageLines[i + PAGES_PER_GROUP] : lines.length
        const last = Math.min(i + PAGES_PER_GROUP, pageLines.length)
        chapters.push({ title: `Pages ${i + 1}–${last}`, markdown: lines.slice(from, to).join('\n').trim() })
      }
    }
  }
  chapters = chapters.flatMap(cutLong).filter((c) => c.markdown.trim())

  // the contents: every heading of level 3 or less, with the chapter it is in (a chapter that begins with it is the entry itself)
  const toc: BookTocEntry[] = []
  const chapterStart: number[] = []
  {
    // line number where each chapter begins, found again in the text
    let cursor = 0
    for (const c of chapters) {
      const firstLine = c.markdown.split('\n')[0]
      const at = lines.findIndex((l, i) => i >= cursor && l === firstLine)
      chapterStart.push(at === -1 ? cursor : at)
      cursor = at === -1 ? cursor : at + 1
    }
  }
  for (const h of headings) {
    if (h.level > 3) continue
    let chapter = 0
    for (let i = 0; i < chapters.length; i++) if (chapterStart[i] <= h.line) chapter = i
    const atStart = chapterStart[chapter] === h.line
    toc.push({ level: h.level, title: h.text, chapter, ...(atStart ? {} : { frag: `h:${h.text}` }) })
  }
  if (toc.length === 0) chapters.forEach((c, i) => toc.push({ level: 1, title: c.title, chapter: i }))
  return { chapters, toc }
}

/** The plain text of Markdown for the search and the model: no marks, the `[page N]` lines kept (to say what page it is) */
export function plainText(markdown: string): string {
  return markdown
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/gm, '')
    .replace(/\|/g, ' ')
    .replace(/[*_`>]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
}

/** A PDF opened for reading (see the top of this file) */
export async function openPdfBook(file: string, name: string): Promise<Book> {
  let parsed: Awaited<ReturnType<typeof parsePdfToMarkdown>>
  try {
    parsed = await parsePdfToMarkdown(file)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/password/i.test(message) || (error as { name?: string })?.name === 'PasswordException') {
      throw new Error('This PDF is protected with a password and cannot be read here.')
    }
    throw error
  }
  if (parsed.textChars < 20) {
    throw new Error(
      'This PDF has no text layer (it is a scan), so it cannot be read here. Attach it to a chat with an OCR model chosen to have its pages recognized.'
    )
  }
  const { chapters, toc } = splitPdf(parsed.markdown)
  const texts = chapters.map((c) => plainText(c.markdown))
  const firstHeading = /^#\s+(.+)$/m.exec(parsed.markdown)?.[1]?.replace(/[*_`]/g, '').trim()
  const infoChapters: BookChapterInfo[] = chapters.map((c, i) => ({ index: i, title: c.title, chars: texts[i].length }))
  return {
    info: {
      title: firstHeading || name,
      author: '',
      language: '',
      cover: '',
      toc,
      chapters: infoChapters,
      drm: false,
    },
    files: { names: [], has: () => false, read: async () => null },
    manifest: new Map(),
    byPath: new Map(),
    spine: chapters.map((_, i) => ({ id: `p${i}`, href: '', type: 'text/markdown', properties: '' })),
    texts,
    markdown: chapters.map((c) => c.markdown),
  }
}
