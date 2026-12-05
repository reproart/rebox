/**
 * PDF text layer → structured markdown, from geometry alone (no pdf.js here, so it is testable).
 *
 * pdf.js hands out positioned text runs. The old parser (officeparser + pdf.js 2.0) joined them
 * with a newline whenever Y changed: no paragraphs, hyphenated words split, running headers on
 * every page, two columns interleaved, no headings — so a PDF became one "section" for search.
 *
 * Here, per page: runs → lines (same baseline) → segments (split at wide gaps) → reading order
 * (two-column bands read left then right) → paragraphs (vertical gap / size change), then over
 * the document: drop running headers/footers and page numbers, mark headings (from the PDF
 * outline when it matches, else by font size), join hyphenated line breaks, add page markers.
 */

import { extractTables, type TableBlock } from './table'
import { cleanText, median } from './text'

export { cleanText }

export interface TextRun {
  str: string
  x: number
  /** baseline, PDF units, grows upwards */
  y: number
  width: number
  fontSize: number
}

export interface PageText {
  width: number
  height: number
  runs: TextRun[]
}

export interface OutlineEntry {
  title: string
  depth: number
  /** 1-based page the entry points to, when known */
  page?: number
}

interface Line {
  text: string
  x: number
  right: number
  y: number
  size: number
  page: number
}

interface Block {
  lines: Line[]
  page: number
  size: number
  y: number
  text: string
  heading?: number
  /** a Markdown table, or rows with a note, from table.ts: the text is final */
  table?: boolean
}

/** Runs on the same baseline become a line; a wide horizontal gap splits it (column gutter, table cell). */
export function buildLines(page: PageText, pageNumber: number): Line[] {
  const runs = page.runs.filter((r) => r.str.length > 0 && r.fontSize > 0)
  if (runs.length === 0) return []
  // baseline groups, top to bottom
  const sorted = [...runs].sort((a, b) => b.y - a.y || a.x - b.x)
  const rows: TextRun[][] = []
  for (const run of sorted) {
    const row = rows[rows.length - 1]
    const tol = Math.max(1, Math.min(run.fontSize, row?.[0].fontSize ?? run.fontSize) * 0.35)
    if (row && Math.abs(row[0].y - run.y) <= tol) row.push(run)
    else rows.push([run])
  }
  const lines: Line[] = []
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x)
    let seg: TextRun[] = []
    const flush = () => {
      const text = cleanText(joinRuns(seg)).replace(/\s+/g, ' ').trim()
      if (text) {
        const size = median(seg.filter((r) => r.str.trim()).map((r) => r.fontSize)) || seg[0].fontSize
        const last = seg[seg.length - 1]
        lines.push({ text, x: seg[0].x, right: last.x + last.width, y: seg[0].y, size, page: pageNumber })
      }
      seg = []
    }
    for (const run of row) {
      const prev = seg[seg.length - 1]
      // a column gutter is ~1.5–2 em; justified word spacing stays well under 1 em
      if (prev && run.x - (prev.x + prev.width) > Math.max(prev.fontSize, run.fontSize) * 1.2) flush()
      seg.push(run)
    }
    flush()
  }
  return lines
}

function joinRuns(runs: TextRun[]): string {
  let out = ''
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i]
    const prev = runs[i - 1]
    if (prev) {
      const gap = run.x - (prev.x + prev.width)
      const needsSpace = gap > Math.min(prev.fontSize, run.fontSize) * 0.15 && !/\s$/.test(out) && !/^\s/.test(run.str)
      if (needsSpace) out += ' '
    }
    out += run.str
  }
  return out
}

/**
 * Reading order: lines spanning the page are read top to bottom; between them, a band of
 * two-column lines is read left column first, then right column.
 */
export function orderLines(lines: Line[], pageWidth: number): Line[] {
  const mid = pageWidth / 2
  const isColumn = (l: Line) =>
    l.right - l.x < pageWidth * 0.55 && (l.right <= mid + pageWidth * 0.04 || l.x >= mid - pageWidth * 0.04)
  const leftCount = lines.filter((l) => isColumn(l) && l.right <= mid + pageWidth * 0.04).length
  const rightCount = lines.filter((l) => isColumn(l) && l.x >= mid - pageWidth * 0.04).length
  const twoColumns = leftCount >= 5 && rightCount >= 5
  const byY = [...lines].sort((a, b) => b.y - a.y || a.x - b.x)
  if (!twoColumns) return byY
  const out: Line[] = []
  let band: Line[] = []
  const flushBand = () => {
    const left = band.filter((l) => l.x < mid - pageWidth * 0.04)
    const right = band.filter((l) => l.x >= mid - pageWidth * 0.04)
    out.push(...left, ...right)
    band = []
  }
  for (const line of byY) {
    if (isColumn(line)) band.push(line)
    else {
      flushBand()
      out.push(line)
    }
  }
  flushBand()
  return out
}

/** Consecutive lines form a paragraph unless the vertical gap or the font size jumps. */
export function buildBlocks(lines: Line[]): Block[] {
  const blocks: Block[] = []
  let cur: Line[] = []
  const flush = () => {
    if (cur.length) {
      blocks.push({ lines: cur, page: cur[0].page, size: median(cur.map((l) => l.size)), y: cur[0].y, text: '' })
    }
    cur = []
  }
  for (const line of lines) {
    const prev = cur[cur.length - 1]
    if (prev) {
      const gap = prev.y - line.y
      const sizeJump = Math.abs(line.size - prev.size) > Math.max(0.8, prev.size * 0.12)
      const tooFar = gap > Math.max(prev.size, line.size) * 1.7 || gap < -prev.size // new column / out of order
      if (sizeJump || tooFar) flush()
    }
    cur.push(line)
  }
  flush()
  for (const b of blocks) b.text = joinLines(b.lines.map((l) => l.text))
  return blocks
}

/** Joins lines of a paragraph, gluing words hyphenated across a line break ("инвер-" + "сия"). */
export function joinLines(lines: string[]): string {
  let out = ''
  for (const line of lines) {
    if (!out) {
      out = line
    } else if (/\p{L}-$/u.test(out) && /^\p{Ll}/u.test(line)) {
      out = out.slice(0, -1) + line
    } else {
      out += ` ${line}`
    }
  }
  return out
}

const normalizeRepeat = (s: string) => s.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()

/**
 * Running headers/footers: short lines near the top/bottom edge whose text (digits masked)
 * repeats on many pages; plus bare page numbers there.
 */
export function findRepeatedEdgeText(pages: { lines: Line[]; height: number }[]): Set<string> {
  const counts = new Map<string, number>()
  for (const page of pages) {
    const seen = new Set<string>()
    for (const line of page.lines) {
      const nearEdge = line.y > page.height * 0.9 || line.y < page.height * 0.1
      if (!nearEdge || line.text.length > 120) continue
      const key = normalizeRepeat(line.text)
      if (!seen.has(key)) {
        seen.add(key)
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
    }
  }
  const minPages = Math.max(3, Math.ceil(pages.length * 0.4))
  return new Set([...counts].filter(([, n]) => n >= minPages).map(([k]) => k))
}

const isPageNumber = (s: string) =>
  /^(?:page\s+|стр\.?\s*|с\.\s*)?[-–—]?\s*\d{1,4}\s*[-–—]?(?:\s*(?:\/|of|из)\s*\d{1,4})?$/i.test(s.trim())

/** Lowercase words without section numbering ("3.2. Self-Improvement" → "self improvement"). */
const normalizeTitle = (s: string) =>
  s
    .toLowerCase()
    .replace(/^\s*(?:(?:\d+|[ivxlc]+|[a-z])(?:[.)]\s*|\s+))+/u, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** Marks headings: outline titles when they match the text, otherwise by font size. Returns heading count. */
export function markHeadings(allBlocks: Block[], outline: OutlineEntry[]): void {
  // tables are not text a heading can be: they also must not decide what the body font size is
  const blocks = allBlocks.filter((b) => !b.table)
  // a page of only a title and a table has no prose to tell the body size: the table's own text then
  const proseChars = blocks.reduce((n, b) => n + b.text.length, 0)
  const bodySize = (() => {
    const weight = new Map<number, number>()
    for (const b of proseChars < 300 ? allBlocks : blocks) {
      const size = Math.round(b.size * 2) / 2
      weight.set(size, (weight.get(size) ?? 0) + b.text.length)
    }
    return [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10
  })()

  // 1. outline (bookmarks): match block text to titles, in document order
  if (outline.length > 0) {
    const titles = outline.map((o) => ({ ...o, key: normalizeTitle(o.title) })).filter((o) => o.key.length > 0)
    let matched = 0
    const used = new Set<number>()
    for (const b of blocks) {
      if (b.text.length > 200) continue
      const key = normalizeTitle(b.text)
      const hit = titles.findIndex(
        (t, i) =>
          !used.has(i) &&
          (t.key === key ||
            (key.length >= 4 && t.key.startsWith(key)) ||
            (t.key.length >= 4 && key.startsWith(t.key))) &&
          (t.page === undefined || Math.abs(t.page - b.page) <= 1)
      )
      if (hit >= 0) {
        used.add(hit)
        b.heading = Math.min(titles[hit].depth + 1, 6)
        matched++
      }
    }
    if (matched >= Math.max(2, Math.ceil(titles.length * 0.5))) return
    for (const b of blocks) b.heading = undefined // outline does not describe this text; fall back
  }

  // 2. font size: short blocks clearly larger than body text
  const headingSizes = [
    ...new Set(
      blocks
        .filter((b) => b.size >= bodySize * 1.15 && b.text.length <= 150 && /\p{L}/u.test(b.text))
        .map((b) => Math.round(b.size * 2) / 2)
    ),
  ].sort((a, b) => b - a)
  const levels = headingSizes.slice(0, 3)
  for (const b of blocks) {
    const size = Math.round(b.size * 2) / 2
    const level = levels.indexOf(size)
    if (level >= 0 && b.text.length <= 150 && /\p{L}/u.test(b.text)) b.heading = level + 1
  }
}

// "1. LICENSE. Subject to…", "12.3 GOVERNING LAW. …", "5. ОБЯЗАННОСТИ СТОРОН. …"
const CLAUSE = /^((?:\d{1,3}\.)+\d{0,3}\.?|\d{1,3}\.?)\s+([\p{Lu}][\p{Lu}\p{N} ,&/()'’-]{2,80}?)\.\s+(\S[\s\S]*)$/u
const ALL_CAPS_TITLE = /^[\p{Lu}\p{N} ,&/()'’:-]{6,120}$/u

/**
 * Documents with one font and no outline (contracts, licenses) still show their structure
 * as numbered clauses with an upper-case name: those become headings, the clause text
 * stays under them. A short all-caps line at the very start becomes the document title.
 */
export function splitNumberedClauses(blocks: Block[]): Block[] {
  const clauses = blocks.filter((b) => CLAUSE.test(b.text)).length
  if (clauses < 2) return blocks
  const out: Block[] = []
  blocks.forEach((b, i) => {
    if (i < 3 && !out.some((o) => o.heading === 1) && ALL_CAPS_TITLE.test(b.text) && /\p{L}{3}/u.test(b.text)) {
      out.push({ ...b, heading: 1 })
      return
    }
    const m = b.text.match(CLAUSE)
    if (!m) {
      out.push(b)
      return
    }
    const depth = (m[1].match(/\d+/g) ?? []).length
    out.push({ ...b, heading: Math.min(depth + 1, 6), text: `${m[1]} ${m[2]}` })
    out.push({ ...b, heading: undefined, text: m[3] })
  })
  return out
}

export interface PdfMarkdown {
  markdown: string
  pages: number
  /** characters of real text; ~0 means a scanned PDF without a text layer */
  textChars: number
  headings: number
}

const NOTE_FLATTENED =
  '> Note: the text below looks like a table that the PDF layout flattened into running text; values may be detached from their row and column labels.'

/** Mostly numbers and no sentences: a table that was not recognised as one. */
export function looksFlattenedTable(text: string): boolean {
  const tokens = text.split(/\s+/).filter(Boolean)
  if (tokens.length < 14) return false
  const numeric = tokens.filter((t) => /^[(+\-−]?\d[\d.,%)]*$/.test(t)).length
  const sentences = (text.match(/[.!?]\s+\p{Lu}/gu) ?? []).length
  return numeric >= 10 && numeric / tokens.length >= 0.4 && sentences <= 1
}

/** Puts each table into the page's blocks, before the first block under it in the same horizontal band. */
function withTables(prose: Block[], tables: TableBlock[], page: number): Block[] {
  const out = [...prose]
  const overlaps = (b: Block, t: TableBlock) => {
    if (b.table || b.lines.length === 0) return false
    const left = Math.min(...b.lines.map((l) => l.x))
    const right = Math.max(...b.lines.map((l) => l.right))
    return left < t.right && right > t.left
  }
  for (const t of [...tables].sort((a, b) => b.top - a.top)) {
    const block: Block = { lines: [], page, size: t.size, y: t.top, text: t.markdown, table: true }
    const at = out.findIndex((b) => b.y < t.top - 0.5 && overlaps(b, t))
    out.splice(at === -1 ? out.length : at, 0, block)
  }
  return out
}

export function pagesToMarkdown(
  pages: PageText[],
  outline: OutlineEntry[] = [],
  options: { pageMarkers?: boolean } = {}
): PdfMarkdown {
  // tables first: their runs leave the prose, which is laid out as before
  const pageTables = pages.map((p) => extractTables(p))
  const pageLines = pages.map((p, i) => ({
    lines: orderLines(buildLines({ ...p, runs: pageTables[i].rest }, i + 1), p.width),
    height: p.height,
  }))
  const repeated = findRepeatedEdgeText(pageLines)
  const blocks: Block[] = []
  for (const [i, page] of pageLines.entries()) {
    const kept = page.lines.filter((l) => {
      const nearEdge = l.y > page.height * 0.9 || l.y < page.height * 0.1
      return !(nearEdge && (repeated.has(normalizeRepeat(l.text)) || isPageNumber(l.text)))
    })
    const prose = buildBlocks(kept).map((b) => ({ ...b, page: i + 1 }))
    blocks.push(...withTables(prose, pageTables[i].tables, i + 1))
  }
  markHeadings(blocks, outline)
  const structured = blocks.some((b) => b.heading) ? blocks : splitNumberedClauses(blocks)

  const out: string[] = []
  let lastPage = 0
  let textChars = 0
  let headings = 0
  for (const b of structured) {
    if (options.pageMarkers !== false && b.page !== lastPage) {
      out.push(`[page ${b.page}]`)
      lastPage = b.page
    }
    textChars += b.text.length
    if (b.heading) {
      headings++
      out.push(`${'#'.repeat(b.heading)} ${b.text}`)
    } else {
      if (!b.table && looksFlattenedTable(b.text)) out.push(NOTE_FLATTENED)
      out.push(b.text)
    }
  }
  return { markdown: out.join('\n\n'), pages: pages.length, textChars, headings }
}
