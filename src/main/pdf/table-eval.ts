import { readFileSync } from 'node:fs'

/** What a run of the table fixtures found, cell by cell (shared by the test and by a manual report). */
export interface TableTruth {
  file: string
  header?: string[]
  rows?: string[][]
  prose?: boolean
}

export const norm = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Markdown pipe tables of a document: each is its header and body rows. */
export function markdownTables(markdown: string): string[][][] {
  const tables: string[][][] = []
  let cur: string[][] | null = null
  for (const line of markdown.split('\n')) {
    if (/^\|.*\|$/.test(line)) {
      if (/^\|(?:\s*:?-{3,}:?\s*\|)+$/.test(line)) continue
      const cells = line
        .slice(1, -1)
        .split(/(?<!\\)\|/)
        .map((c) => norm(c.replace(/\\\|/g, '|')))
      if (!cur) {
        cur = []
        tables.push(cur)
      }
      cur.push(cells)
    } else cur = null
  }
  return tables
}

/** Share of the expected cells (header included) found at the same row and column. */
export function scoreTable(truth: TableTruth, found: string[][]): number {
  const expected = [truth.header ?? [], ...(truth.rows ?? [])]
  let total = 0
  let ok = 0
  expected.forEach((row, r) =>
    row.forEach((cell, c) => {
      total++
      if (norm(cell) === (found[r]?.[c] ?? '')) ok++
    })
  )
  return total === 0 ? 1 : ok / total
}

export function bestScore(truth: TableTruth, tables: string[][][]): number {
  return tables.reduce((best, t) => Math.max(best, scoreTable(truth, t)), 0)
}

export function readTruth(path: string): TableTruth[] {
  return JSON.parse(readFileSync(path, 'utf8'))
}
