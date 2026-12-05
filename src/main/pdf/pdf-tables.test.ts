// @vitest-environment node
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parsePdfToMarkdown } from './index'
import { bestScore, markdownTables, readTruth, scoreTable } from './table-eval'

/**
 * PDFs printed from HTML tables with a known grid (src/main/pdf/fixtures, made by
 * scripts/pdf-tables/generate.cjs). Each table is scored by the share of its cells found at the
 * right row and column; the PDFs of plain text must give no table at all.
 */

const dir = path.join(__dirname, 'fixtures')
const truth = readTruth(path.join(dir, 'truth.json'))
const parse = async (file: string) => (await parsePdfToMarkdown(path.join(dir, `${file}.pdf`))).markdown

describe('table fixtures', () => {
  const withTables = truth.filter((t) => !t.prose)

  it.each(withTables.map((t) => [t.file, t] as const))('%s: every cell at its place', async (_file, t) => {
    const tables = markdownTables(await parse(t.file))
    // the entry of a file with two tables matches one of them
    expect(bestScore(t, tables)).toBe(1)
  })

  it('reads at least 98% of all cells, over all fixtures', async () => {
    let ok = 0
    let total = 0
    for (const t of withTables) {
      const cells = [t.header ?? [], ...(t.rows ?? [])].flat().length
      total += cells
      ok += bestScore(t, markdownTables(await parse(t.file))) * cells
    }
    expect(ok / total).toBeGreaterThanOrEqual(0.98)
  })

  it.each(truth.filter((t) => t.prose).map((t) => [t.file] as const))(
    '%s: no table is made of plain text',
    async (file) => {
      const md = await parse(file)
      expect(markdownTables(md)).toEqual([])
      expect(md).not.toContain('could not be reconstructed')
    }
  )

  it('a table does not swallow the paragraphs around it', async () => {
    const md = await parse('two-tables')
    expect(markdownTables(md)).toHaveLength(2)
    const second = md.indexOf('| Key | First | Second |')
    expect(md.slice(0, second)).toMatch(/\n\n[a-z ]+\.\n\n\| Key \| One/) // a paragraph between the two tables
    expect(md.slice(md.indexOf('| b3 |'))).toMatch(/\n\n[a-z ]+\.$/) // and one after the last
  })

  it('writes a table with the header, the alignment of numbers and nothing else', async () => {
    const md = await parse('russian')
    expect(md).toContain('| Наименование | Кол-во | Цена, руб. | Сумма, руб. |')
    expect(md).toContain('| --- | ---: | ---: | ---: |')
    expect(scoreTable({ file: 'x', header: ['a'], rows: [] }, [['a']])).toBe(1)
  })
})
