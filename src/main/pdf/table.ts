import type { PageText, TextRun } from './layout'
import { cleanText, median, toScript } from './text'

/**
 * Tables in a PDF text layer, from geometry alone.
 *
 * pdf.js gives every cell as its own text run. Runs are grouped into rows by baseline (raised and
 * lowered runs, such as the 19 in 10^19, join the row of the run they belong to), rows into cells by
 * the gap between runs, and consecutive rows with two or more cells into a candidate. The candidate's
 * columns are the merged x-intervals of its cells; it is a table when the cells sit in those columns,
 * has a header and at least two more rows, and does not look like running text (two prose columns, a
 * list with bullets).
 *
 * What is not sure is not passed off as a table: a candidate that fails the checks but looks tabular
 * is written as plain rows with a note saying the columns could not be reconstructed, so a reader
 * (the model) does not trust the order of its cells. Everything else stays as prose.
 */

interface Cell {
  x: number
  right: number
  text: string
  runs: TextRun[]
}

interface Row {
  y: number
  fs: number
  cells: Cell[]
}

interface Col {
  x: number
  right: number
}

/** A cell placed in the columns: it may span several (a merged header). */
interface Placed {
  text: string
  from: number
  to: number
  /** centre of the cell on the page */
  cx: number
}

export interface TableBlock {
  kind: 'table' | 'rows'
  /** baseline of the first row, PDF units */
  top: number
  bottom: number
  left: number
  right: number
  rows: number
  cols: number
  /** median font size of the table's text */
  size: number
  markdown: string
  runs: Set<TextRun>
}

const NOTE_ROWS =
  '> Note: the PDF has a table here that could not be reconstructed reliably. Its rows are listed top to bottom with cells separated by " | ", but a value may not belong to the column it appears under: check numbers against the source.'

const LIST_MARKER = /^(?:[•◦▪▫‣∙·*\-–—]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)]|\(?[ivxlc]{1,5}[.)])$/u
const NUMERIC = /^[\s(+\-−–]*[$€£¥₽]?\s*\d[\d\s.,'’]*\s*(?:%|[a-zA-Zа-яА-Я.]{0,4})?[)]?$/u

// --- runs → rows ------------------------------------------------------------------------------

interface Placement {
  run: TextRun
  baseline: number
  script?: 'sup' | 'sub'
}

/** A small run right after a larger one, a little above or below its baseline, belongs to that baseline. */
function placeRuns(runs: TextRun[]): Placement[] {
  const byY = [...runs].sort((a, b) => b.y - a.y)
  const position = new Map(byY.map((r, i) => [r, i]))
  const maxSize = Math.max(...runs.map((r) => r.fontSize))
  return runs.map((run) => {
    let best: TextRun | null = null
    let bestDist = Number.POSITIVE_INFINITY
    const index = position.get(run) ?? 0
    for (const dir of [-1, 1]) {
      for (let i = index + dir; i >= 0 && i < byY.length; i += dir) {
        const host = byY[i]
        const dy = run.y - host.y
        if (Math.abs(dy) > maxSize) break // further runs are on other lines
        if (run.fontSize >= host.fontSize * 0.8) continue
        const up = dy > host.fontSize * 0.15 && dy < host.fontSize * 0.8
        const down = dy < -host.fontSize * 0.1 && dy > -host.fontSize * 0.5
        if (!up && !down) continue
        const dx = run.x - (host.x + host.width)
        if (dx < -host.fontSize * 0.3 || dx > host.fontSize * 0.5) continue
        const dist = Math.abs(dx) + Math.abs(dy)
        if (dist < bestDist) {
          best = host
          bestDist = dist
        }
      }
    }
    return best
      ? { run, baseline: best.y, script: run.y > best.y ? ('sup' as const) : ('sub' as const) }
      : { run, baseline: run.y }
  })
}

function buildRows(runs: TextRun[]): Row[] {
  const placed = placeRuns(runs).sort((a, b) => b.baseline - a.baseline || a.run.x - b.run.x)
  const groups: Placement[][] = []
  for (const p of placed) {
    const group = groups[groups.length - 1]
    const ref = group?.find((q) => !q.script) ?? group?.[0]
    const tol = Math.max(1, Math.min(p.run.fontSize, ref?.run.fontSize ?? p.run.fontSize) * 0.35)
    if (group && ref && Math.abs(ref.baseline - p.baseline) <= tol) group.push(p)
    else groups.push([p])
  }
  const rows: Row[] = []
  for (const group of groups) {
    group.sort((a, b) => a.run.x - b.run.x)
    const main = group.filter((p) => !p.script)
    const fs = median((main.length ? main : group).map((p) => p.run.fontSize))
    const cells: Cell[] = []
    let cell: (Cell & { raw: string }) | null = null
    let prev: Placement | null = null
    for (const p of group) {
      const gap = prev ? p.run.x - (prev.run.x + prev.run.width) : 0
      const limit = p.script ? fs * 0.8 : Math.max(fs, p.run.fontSize) * 0.9
      if (cell && prev && gap <= limit) {
        const glue =
          p.script || gap <= Math.min(fs, p.run.fontSize) * 0.15 || /\s$/.test(cell.raw) || /^\s/.test(p.run.str)
        cell.raw += (glue ? '' : ' ') + (p.script ? toScript(p.run.str, p.script) : p.run.str)
        cell.right = Math.max(cell.right, p.run.x + p.run.width)
        cell.runs.push(p.run)
      } else {
        cell = {
          x: p.run.x,
          right: p.run.x + p.run.width,
          text: '',
          runs: [p.run],
          raw: p.script ? toScript(p.run.str, p.script) : p.run.str,
        }
        cells.push(cell)
      }
      prev = p
    }
    for (const c of cells as (Cell & { raw: string })[]) {
      c.text = cleanCell(c.raw)
    }
    const kept = cells.filter((c) => c.text.length > 0)
    if (kept.length) rows.push({ y: group[0].baseline, fs, cells: kept })
  }
  return rows
}

/** Text of a cell: control characters out, spaces collapsed, dot leaders of a table of contents dropped. */
function cleanCell(raw: string): string {
  return cleanText(raw)
    .replace(/\s*(?:\.{4,}|…{2,}|(?:\. ){4,})\s*$/u, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// --- candidates ------------------------------------------------------------------------------

function groupCandidates(rows: Row[]): Row[][] {
  const groups: Row[][] = []
  let cur: Row[] = []
  const flush = () => {
    if (cur.some((r) => r.cells.length >= 2)) groups.push(cur)
    cur = []
  }
  for (const row of rows) {
    const prev = cur[cur.length - 1]
    if (prev && prev.y - row.y > 3 * Math.max(prev.fs, row.fs)) flush()
    if (row.cells.length >= 2) cur.push(row)
    // a single cell may be the second line of a cell above: kept for now, trimmed later if it is not
    else if (cur.length > 0) cur.push(row)
    else flush()
  }
  flush()
  return groups
}

const mode = (values: number[]) => {
  const counts = new Map<number, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0
}

function mergeIntervals(intervals: Col[], tol: number): Col[] {
  const sorted = [...intervals].sort((a, b) => a.x - b.x)
  const out: Col[] = []
  for (const iv of sorted) {
    const last = out[out.length - 1]
    if (last && iv.x <= last.right + tol) last.right = Math.max(last.right, iv.right)
    else out.push({ ...iv })
  }
  return out
}

function columnsOf(cell: Cell, cols: Col[], tol: number): number[] {
  return cols.flatMap((c, i) => (cell.x < c.right + tol && cell.right > c.x - tol ? [i] : []))
}

interface Analysis {
  rows: Row[]
  /** logical rows after continuation lines were merged, cells placed in columns */
  grid: Placed[][]
  cols: Col[]
  /** cells that lie in no column */
  strays: number
  /** rows after the table, which may start another one */
  rest: Row[]
}

/** Places the cells of a candidate in columns and merges continuation lines. Null when it has no columns. */
function analyse(candidate: Row[]): Analysis | null {
  const multi = candidate.filter((r) => r.cells.length >= 2)
  const m = mode(multi.map((r) => r.cells.length))
  if (m < 2) return null
  const fs = median(candidate.map((r) => r.fs))
  const tol = fs * 0.25
  const full = multi.filter((r) => r.cells.length === m)
  const cols = mergeIntervals(
    full.flatMap((r) => r.cells.map((c) => ({ x: c.x, right: c.right }))),
    fs * 0.3
  )
  if (cols.length < 2) return null

  // rows → cells placed in columns
  type PRow = { row: Row; placed: Placed[]; strays: number }
  let rows: PRow[] = candidate.map((r) => {
    const placed: Placed[] = []
    let strays = 0
    for (const c of r.cells) {
      const idx = columnsOf(c, cols, tol)
      if (idx.length === 0) strays++
      else placed.push({ text: c.text, from: idx[0], to: idx[idx.length - 1], cx: (c.x + c.right) / 2 })
    }
    return { row: r, placed, strays }
  })
  const inFirst = (p: PRow) => p.placed.some((c) => c.from === 0)
  const absorbed: Row[] = []

  // A label in the first column between two header lines whose own first column is empty is one
  // merged cell ("Region" over two lines): it moves into the first header line.
  if (
    rows.length >= 3 &&
    !inFirst(rows[0]) &&
    rows[1].row.cells.length === 1 &&
    inFirst(rows[1]) &&
    !inFirst(rows[2])
  ) {
    const between =
      rows[0].row.y - rows[1].row.y <= 1.5 * rows[1].row.fs && rows[1].row.y - rows[2].row.y <= 1.5 * rows[1].row.fs
    if (between) {
      absorbed.push(rows[1].row)
      rows[0] = { ...rows[0], placed: [{ ...rows[1].placed[0] }, ...rows[0].placed] }
      rows = [rows[0], ...rows.slice(2)]
    }
  }

  // Records. A line with a first-column cell starts one; the other lines (a cell that wraps, text
  // centred between its neighbours) join the nearest start if they are close enough to it.
  const anchors = rows.map((r, i) => (inFirst(r) ? i : -1)).filter((i) => i >= 0)
  const anchorGaps = anchors.slice(1).map((a, k) => rows[anchors[k]].row.y - rows[a].row.y)
  const anchorGap = anchorGaps.length ? median(anchorGaps) : Number.POSITIVE_INFINITY
  const join = (record: PRow[]): Placed[] => {
    const cells: Placed[] = []
    for (const line of record) {
      for (const c of line.placed) {
        const same =
          cells.find((l) => l.from === c.from && l.to === c.to) ??
          cells.find((l) => l.from <= c.from && l.to >= c.from && l.to === l.from)
        if (same) same.text = `${same.text} ${c.text}`.trim()
        else cells.push({ ...c })
      }
    }
    return cells
  }
  const members = new Map<number, number[]>() // record (the row index of its first-column line) → its rows
  const recordOf: number[] = []
  const orphans = new Set<number>()
  let stop = rows.length
  const spansColumns = (p: PRow) =>
    p.row.cells.length === 1 && p.placed.length === 1 && p.placed[0].to > p.placed[0].from
  for (let i = 0; i < rows.length && i < stop; i++) {
    const pr = rows[i]
    // a single line running across several columns, below the header, is a paragraph
    if (i > 0 && spansColumns(pr)) {
      stop = i
      break
    }
    // a lone first-column line that reads like a sentence, or stands apart from the rows, is the text after the table
    if (i > 0 && pr.row.cells.length === 1 && inFirst(pr)) {
      const apart = rows[i - 1].row.y - pr.row.y > 1.3 * anchorGap
      if (pr.placed[0].text.split(/\s+/).length >= 4 || apart) {
        stop = i
        break
      }
    }
    if (inFirst(pr)) {
      members.set(i, [...(members.get(i) ?? []), i]) // lines above that were already given to it stay
      recordOf[i] = i
      continue
    }
    // a line that is not the start of a record joins the neighbour it is closer to: the line above
    // (a wrapped cell) or the first line of the record below (text centred in its cell)
    const prevGap = i > 0 && recordOf[i - 1] !== undefined ? rows[i - 1].row.y - pr.row.y : Number.POSITIVE_INFINITY
    const nextGap =
      i + 1 < rows.length && inFirst(rows[i + 1]) ? pr.row.y - rows[i + 1].row.y : Number.POSITIVE_INFINITY
    const target = prevGap <= nextGap ? recordOf[i - 1] : i + 1
    const gap = Math.min(prevGap, nextGap)
    const single = pr.row.cells.length === 1
    const closeEnough = Number.isFinite(gap) && gap <= 1.45 * pr.row.fs && (single || gap <= 0.85 * anchorGap)
    // a narrower cell under a merged one is the next header line, not more text of the merged cell
    const above = recordOf[i - 1] !== undefined ? rows[recordOf[i - 1]].placed : []
    const underSpan = pr.placed.some((c) =>
      above.some((l) => l.to > l.from && l.from <= c.from && l.to >= c.to && (c.from > l.from || c.to < l.to))
    )
    // a line with cells in two columns the record does not have yet is a row of its own (the next header line)
    const recordCols = new Set((members.get(target) ?? []).flatMap((k) => rows[k].placed.map((c) => c.from)))
    const newColumns = target === i + 1 ? 0 : pr.placed.filter((c) => !recordCols.has(c.from)).length
    const startsRow = !single && newColumns >= 2
    if (closeEnough && !underSpan && !startsRow && pr.placed.length > 0 && target !== undefined) {
      if (target === i + 1) {
        // the record starts below: it gains this line, and the line's own record index is that one
        members.set(i + 1, [i, ...(members.get(i + 1) ?? [])])
        recordOf[i] = i + 1
      } else {
        members.get(target)?.push(i)
        recordOf[i] = target
      }
    } else if (single) {
      stop = i // a paragraph under the table, or a line of other text
      break
    } else {
      orphans.add(i)
      recordOf[i] = i
    }
  }

  const kept: Row[] = []
  const grid: Placed[][] = []
  let strays = 0
  const done = new Set<number>()
  for (let i = 0; i < Math.min(rows.length, stop); i++) {
    const record = members.get(i)
    if (record && !done.has(i)) {
      done.add(i)
      const lines = [...record].sort((x, y) => x - y).map((k) => rows[k])
      grid.push(join(lines))
      for (const l of lines) kept.push(l.row)
      strays += lines.reduce((n, l) => n + l.strays, 0)
    } else if (orphans.has(i)) {
      grid.push(join([rows[i]]))
      kept.push(rows[i].row)
      strays += rows[i].strays
    }
  }
  // grid order follows the rows: a record that starts with a line above its first-column line is placed by its first line
  return {
    rows: [...kept, ...absorbed].sort((a, b) => b.y - a.y),
    grid,
    cols,
    strays,
    rest: rows.slice(stop).map((r) => r.row),
  }
}

// --- verdicts and output -----------------------------------------------------------------------

type Verdict = 'table' | 'rows' | 'prose'

function judge(a: Analysis): Verdict {
  const { grid, cols } = a
  if (grid.length < 3) return 'prose'
  // most rows must have several cells: one or two lines with a gap in them are not a table
  const multiRows = grid.filter((r) => r.length >= 2).length
  if (multiRows < 3 || multiRows < grid.length * 0.6) return 'prose'
  const cellTexts = grid.flat().map((c) => c.text)
  const medianLen = median(cellTexts.map((t) => t.length))
  // two columns of sentences are the two columns of a page
  const words = (t: string) => t.split(/\s+/).filter(Boolean).length
  const columnWords = (col: number) => median(grid.map((r) => words(r.find((c) => c.from === col)?.text ?? '')))
  if (cols.length === 2 && columnWords(0) >= 3 && columnWords(1) >= 3) return 'prose'
  if (medianLen > 80) return 'prose'
  // bullets and numbered items are laid out as two cells but are a list
  const first = grid.map((r) => r.find((c) => c.from === 0)?.text ?? '')
  const markers = first.filter((t) => t && LIST_MARKER.test(t)).length
  if (markers >= first.filter(Boolean).length * 0.8 && first.filter(Boolean).length >= 2) return 'prose'

  // a table of contents: titles, dot leaders, page numbers
  if (cellTexts.filter((t) => /(?:\.\s?){5,}/.test(t)).length >= 2) return 'prose'
  // a label with a paragraph beside it: the first column is empty on most lines
  if (grid.filter((r) => !r.some((c) => c.from === 0)).length > grid.length * 0.4) return 'prose'

  // text running across columns in the body is a paragraph (a bold run-in heading, then lines of text)
  const spanning = grid.slice(2).filter((r) => r.some((c) => c.to > c.from)).length
  if (spanning >= Math.max(1, (grid.length - 2) * 0.3)) return 'prose'

  const cells = grid.flat().length
  const fill = cells / (grid.length * cols.length)
  const strayShare = a.strays / (cells + a.strays)
  // several numbers in one cell: neighbouring columns that ran together
  const crowded = grid.flat().filter((c) => {
    const tokens = c.text.split(/\s+/).filter(Boolean)
    return tokens.length >= 3 && tokens.filter((t) => isNumeric(t)).length >= tokens.length * 0.6
  }).length
  const headerGaps = grid[0].length < cols.length * 0.6
  if (fill >= 0.5 && strayShare <= 0.1 && crowded <= cells * 0.1 && !headerGaps) return 'table'
  // looks tabular but did not pass: numbers or short cells; lines of text (a poem, a dialogue) are prose
  const numericShare = cellTexts.filter(isNumeric).length / cellTexts.length
  const shortCells = median(cellTexts.map((t) => t.split(/\s+/).filter(Boolean).length)) <= 3
  return medianLen <= 45 && (numericShare >= 0.25 || shortCells) ? 'rows' : 'prose'
}

const esc = (s: string) => s.replace(/\|/g, '\\|')

function isNumeric(s: string) {
  return NUMERIC.test(s)
}

const YEAR = /^(?:19|20)\d\d$/

/** Header labels per column, and how many grid rows they used. */
function headerOf(a: Analysis): { labels: string[]; depth: number } {
  const { grid, cols } = a
  const n = cols.length
  const first = grid[0]
  // a first row of numbers (years aside) is data: the table has no header
  const numeric = first.filter((c) => isNumeric(c.text) && !YEAR.test(c.text)).length
  if (numeric >= Math.max(1, first.length * 0.5)) return { labels: Array(n).fill(''), depth: 0 }
  const labelsOf = (row: Placed[]) => {
    const labels: string[] = Array(n).fill('')
    for (const c of row) labels[c.from] = c.text
    return labels
  }
  const second = grid[1]
  if (
    second &&
    grid.length >= 4 &&
    second.length > first.length &&
    second.filter((c) => !isNumeric(c.text)).length >= second.length * 0.5
  ) {
    // a merged parent over sub-columns: "2025" over "Q1", "Q2" gives "2025 Q1", "2025 Q2"
    const centre = cols.map((c) => (c.x + c.right) / 2)
    const parentOf = centre.map((cx) =>
      first.reduce((best, c) => (Math.abs(c.cx - cx) < Math.abs(best.cx - cx) ? c : best), first[0])
    )
    const children = new Map<Placed, number>()
    for (const c of second) children.set(parentOf[c.from], (children.get(parentOf[c.from]) ?? 0) + 1)
    if ([...children.values()].some((k) => k >= 2)) {
      const child = labelsOf(second)
      const labels = parentOf.map((p, i) =>
        [p.text, child[i]].filter((t, j, all) => t && all.indexOf(t) === j).join(' ')
      )
      return { labels, depth: 2 }
    }
  }
  return { labels: labelsOf(first), depth: 1 }
}

function toMarkdown(a: Analysis): string {
  const { grid, cols } = a
  const n = cols.length
  const { labels, depth } = headerOf(a)
  const body = grid.slice(depth)
  const rightAligned = cols.map((_, i) => {
    const texts = body.flatMap((r) => r.filter((c) => c.from === i).map((c) => c.text))
    return texts.length >= 2 && texts.every(isNumeric)
  })
  const lines = [
    `| ${labels.map(esc).join(' | ')} |`,
    `| ${rightAligned.map((r) => (r ? '---:' : '---')).join(' | ')} |`,
  ]
  for (const row of body) {
    const cells: string[] = Array(n).fill('')
    for (const c of row) cells[c.from] = cells[c.from] ? `${cells[c.from]} ${c.text}` : c.text
    lines.push(`| ${cells.map(esc).join(' | ')} |`)
  }
  return lines.join('\n')
}

function toRows(rows: Row[]): string {
  const lines = rows.map((r) => r.cells.map((c) => c.text).join(' | '))
  return `${NOTE_ROWS}\n\n\`\`\`text\n${lines.join('\n')}\n\`\`\``
}

/** Tables of a page and the runs that are left for prose. */
export function extractTables(page: PageText): { tables: TableBlock[]; rest: TextRun[] } {
  const runs = page.runs.filter((r) => r.str.trim().length > 0 && r.fontSize > 0)
  if (runs.length < 6) return { tables: [], rest: page.runs }
  const rows = buildRows(runs)
  const tables: TableBlock[] = []
  const used = new Set<TextRun>()
  const queue = groupCandidates(rows)
  while (queue.length > 0) {
    const candidate = queue.shift() as Row[]
    const a = analyse(candidate)
    if (!a) continue
    // what followed the table in the same group may be another table
    if (a.rest.length > 0) queue.push(...groupCandidates(a.rest))
    const verdict = judge(a)
    if (verdict === 'prose') continue
    // a title line above a wide table (a heading with a number in front of it) stays a heading
    if (verdict === 'rows') {
      const widest = Math.max(...a.rows.map((r) => r.cells.length))
      while (a.rows.length > 3 && a.rows[0].cells.length <= 2 && widest >= 5) a.rows = a.rows.slice(1)
    }
    const members = a.rows.flatMap((r) => r.cells.flatMap((c) => c.runs))
    for (const r of members) used.add(r)
    tables.push({
      kind: verdict,
      top: a.rows[0].y,
      bottom: a.rows[a.rows.length - 1].y,
      left: Math.min(...a.rows.flatMap((r) => r.cells.map((c) => c.x))),
      right: Math.max(...a.rows.flatMap((r) => r.cells.map((c) => c.right))),
      rows: a.grid.length,
      cols: a.cols.length,
      size: median(a.rows.map((r) => r.fs)),
      markdown: verdict === 'table' ? toMarkdown(a) : toRows(a.rows),
      runs: new Set(members),
    })
  }
  return { tables, rest: page.runs.filter((r) => !used.has(r)) }
}
