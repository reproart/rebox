import { describe, expect, it } from 'vitest'
import { looksFlattenedTable, type PageText, pagesToMarkdown, type TextRun } from './layout'
import { extractTables } from './table'

const run = (str: string, x: number, y: number, fontSize = 10): TextRun => ({
  str,
  x,
  y,
  width: str.length * fontSize * 0.5,
  fontSize,
})
const page = (runs: TextRun[]): PageText => ({ width: 600, height: 800, runs })

/** A table as runs: cells at the given x positions, rows `step` apart from the top. */
function grid(rows: string[][], xs: number[], top = 700, step = 14, fs = 10): TextRun[] {
  return rows.flatMap((row, r) => row.flatMap((cell, c) => (cell ? [run(cell, xs[c], top - r * step, fs)] : [])))
}

const md = (runs: TextRun[]) => pagesToMarkdown([page(runs)], [], { pageMarkers: false }).markdown

describe('simple tables', () => {
  it('turns aligned rows into a Markdown table', () => {
    const runs = grid(
      [
        ['Name', 'Qty', 'Price'],
        ['Bolt', '100', '1.25'],
        ['Nut', '200', '0.98'],
      ],
      [50, 200, 300]
    )
    expect(md(runs)).toBe(
      ['| Name | Qty | Price |', '| --- | ---: | ---: |', '| Bolt | 100 | 1.25 |', '| Nut | 200 | 0.98 |'].join('\n')
    )
  })

  it('keeps words of one cell together and cells apart', () => {
    const runs = [
      run('Item name', 50, 700),
      run('Remarks', 250, 700),
      run('Big', 50, 686),
      run('green', 75, 686),
      run('apple', 105, 686),
      run('very', 250, 686),
      run('sweet', 275, 686),
      run('Small', 50, 672),
      run('red', 82, 672),
      run('pear', 100, 672),
      run('sour', 250, 672),
    ]
    expect(md(runs)).toContain('| Big green apple | very sweet |')
    expect(md(runs)).toContain('| Small red pear | sour |')
  })

  it('escapes the pipe character in a cell', () => {
    const runs = grid(
      [
        ['A', 'B'],
        ['x|y', '1'],
        ['z', '2'],
      ],
      [50, 200]
    )
    expect(md(runs)).toContain('| x\\|y | 1 |')
  })

  it('keeps empty cells empty', () => {
    const runs = grid(
      [
        ['Id', 'x', 'y'],
        ['a', '1', ''],
        ['b', '', '2'],
        ['c', '3', '4'],
      ],
      [50, 150, 250]
    )
    expect(md(runs)).toContain('| a | 1 |  |')
    expect(md(runs)).toContain('| b |  | 2 |')
  })

  it('does not take a header from a row of numbers', () => {
    const runs = grid(
      [
        ['1', '2.5'],
        ['2', '3.5'],
        ['3', '4.5'],
      ],
      [50, 200]
    )
    expect(md(runs).split('\n')[0]).toBe('|  |  |')
  })

  it('right-aligns a numeric column and lines up with right-aligned cells', () => {
    // right-aligned numbers have different x but the same right edge
    const runs = [
      run('Label', 50, 700),
      run('Amount', 300, 700),
      run('One', 50, 686),
      run('5', 335, 686),
      run('Two', 50, 672),
      run('1250', 320, 672),
      run('Three', 50, 658),
      run('42', 330, 658),
    ]
    const out = md(runs)
    expect(out).toContain('| --- | ---: |')
    expect(out).toContain('| Two | 1250 |')
  })

  it('writes a raised exponent into its cell', () => {
    const base = grid(
      [
        ['Model', 'Cost'],
        ['A', '2.3 · 10'],
        ['B', '1.5 · 10'],
        ['C', '9.6 · 10'],
      ],
      [50, 200]
    )
    // exponents: smaller, a little above the baseline, right after the text
    const exp = (r: number, text: string) => run(text, 200 + 8 * 5, 700 - r * 14 + 4, 7)
    const out = md([...base, exp(1, '19'), exp(2, '20'), exp(3, '18')])
    expect(out).toContain('| A | 2.3 · 10¹⁹ |')
    expect(out).toContain('| B | 1.5 · 10²⁰ |')
    expect(out).toContain('| C | 9.6 · 10¹⁸ |')
  })
})

describe('cells of several lines', () => {
  const xs = [50, 150, 400]
  it('joins a wrapped cell (text at the top of its cell)', () => {
    const runs = [
      ...grid([['Feature', 'Description', 'Notes']], xs, 700),
      run('Latency', 50, 676),
      run('answers within a hundred', 150, 676),
      run('p95', 400, 676),
      run('milliseconds in the typical case', 150, 664),
      run('Storage', 50, 640),
      run('kept for ninety days', 150, 640),
      run('archived', 400, 640),
      run('Speed', 50, 616),
      run('fast', 150, 616),
      run('ok', 400, 616),
    ]
    const out = md(runs)
    expect(out).toContain('| Latency | answers within a hundred milliseconds in the typical case | p95 |')
    expect(out).toContain('| Storage | kept for ninety days | archived |')
  })

  it('joins a wrapped cell whose text is centred in the row', () => {
    const runs = [
      ...grid([['Feature', 'Description', 'Notes']], xs, 700),
      run('first line of the text', 150, 682),
      run('Latency', 50, 670),
      run('second line of the text', 150, 670),
      run('p95', 400, 670),
      run('third line of the text', 150, 658),
      run('Storage', 50, 634),
      run('short', 150, 634),
      run('notes', 400, 634),
      run('Speed', 50, 610),
      run('fast', 150, 610),
      run('ok', 400, 610),
    ]
    const out = md(runs)
    expect(out).toContain('| Latency | first line of the text second line of the text third line of the text | p95 |')
    expect(out).toContain('| Storage | short | notes |')
  })

  it('merges a two-line header', () => {
    const runs = [
      ...grid([['Layer Type', 'Complexity', 'Sequential', 'Path Length']], [50, 150, 260, 360], 700),
      run('Operations', 260, 689),
      ...grid(
        [
          ['Self-Attention', 'O(1)', 'O(1)', 'O(1)'],
          ['Recurrent', 'O(n)', 'O(n)', 'O(n)'],
          ['Convolution', 'O(k)', 'O(1)', 'O(log n)'],
        ],
        [50, 150, 260, 360],
        675
      ),
    ]
    const out = md(runs)
    expect(out).toContain('| Layer Type | Complexity | Sequential Operations | Path Length |')
    expect(out).toContain('| Recurrent | O(n) | O(n) | O(n) |')
  })

  it('does not merge rows of a tight table whose first cell is empty', () => {
    const runs = grid(
      [
        ['Name', 'Value', 'Unit'],
        ['Speed', '10', 'm/s'],
        ['', '20', 'km/h'],
        ['Mass', '5', 'kg'],
        ['Time', '7', 's'],
        ['Force', '3', 'N'],
        ['Power', '9', 'W'],
      ],
      [50, 200, 300]
    )
    const out = md(runs)
    expect(out).toContain('| Speed | 10 | m/s |')
    expect(out).toContain('|  | 20 | km/h |')
  })
})

describe('merged header cells', () => {
  it('names sub-columns after the merged cell above them, and keeps a label that spans the header lines', () => {
    const runs = [
      run('2025', 160, 700),
      run('2026', 290, 700),
      run('Region', 50, 693),
      run('Q1', 150, 686),
      run('Q2', 200, 686),
      run('Q1', 280, 686),
      run('Q2', 330, 686),
      ...grid(
        [
          ['North', '10', '12', '14', '15'],
          ['South', '8', '9', '11', '13'],
        ],
        [50, 150, 200, 280, 330],
        670
      ),
    ]
    const out = md(runs)
    expect(out).toContain('| Region | 2025 Q1 | 2025 Q2 | 2026 Q1 | 2026 Q2 |')
    expect(out).toContain('| North | 10 | 12 | 14 | 15 |')
  })
})

describe('what is not a table', () => {
  it('leaves two columns of text alone', () => {
    const runs: TextRun[] = []
    for (let i = 0; i < 8; i++) {
      runs.push(run(`left column line ${i} with words`, 50, 700 - i * 12))
      runs.push(run(`right column line ${i} with words`, 320, 700 - i * 12))
    }
    expect(extractTables(page(runs)).tables).toEqual([])
  })

  it('leaves a bulleted list alone', () => {
    const runs: TextRun[] = []
    for (let i = 0; i < 5; i++) {
      runs.push(run('•', 50, 700 - i * 14))
      runs.push(run(`item ${i} of the list, with a few words`, 70, 700 - i * 14))
    }
    expect(extractTables(page(runs)).tables).toEqual([])
  })

  it('drops the dot leaders of a table of contents (title and page number are left)', () => {
    const runs: TextRun[] = []
    for (let i = 0; i < 5; i++) {
      runs.push(run(`${i + 1} Section title ${'. '.repeat(20)}`, 50, 700 - i * 14))
      runs.push(run(String(3 + i * 7), 450, 700 - i * 14))
    }
    const out = md(runs)
    expect(out).toContain('| 1 Section title | 3 |')
    expect(out).not.toContain('. . .')
  })

  it('leaves a contents list whose leaders are separate dots alone', () => {
    const runs: TextRun[] = []
    for (let i = 0; i < 5; i++) {
      runs.push(run(`${i + 1} Section title`, 50, 700 - i * 14))
      runs.push(run('. . . . . . . . . . . . . . . . . . . . .', 150, 700 - i * 14))
      runs.push(run(String(3 + i * 7), 450, 700 - i * 14))
    }
    expect(extractTables(page(runs)).tables).toEqual([])
  })

  it('leaves two rows alone: a header and one line is not enough to call a table', () => {
    expect(
      extractTables(
        page(
          grid(
            [
              ['Name', 'Value'],
              ['a', '1'],
            ],
            [50, 200]
          )
        )
      ).tables
    ).toEqual([])
  })

  it('keeps text before and after the table as paragraphs, in order', () => {
    const runs = [
      run('Intro paragraph before the table, it is long enough to be a line.', 50, 740),
      ...grid(
        [
          ['A', 'B'],
          ['1', '2'],
          ['3', '4'],
        ],
        [50, 200],
        700
      ),
      run('Closing paragraph after the table that has some words in it.', 50, 640),
    ]
    const out = md(runs)
    expect(out.indexOf('Intro')).toBeLessThan(out.indexOf('| A | B |'))
    expect(out.indexOf('| A | B |')).toBeLessThan(out.indexOf('Closing'))
  })
})

describe('what could not be reconstructed is said so', () => {
  it('lists the rows with a note when neighbouring columns ran together', () => {
    // seven numbers in one cell: the columns were glued
    const runs = grid(
      [
        ['Name', 'a b c'],
        ['x', '1 512 2048 8 64 64 0.1'],
        ['y', '2 256 1024 4 32 32 0.1'],
        ['z', '3 128 512 2 16 16 0.1'],
      ],
      [50, 200]
    )
    const out = md(runs)
    expect(out).toContain('could not be reconstructed reliably')
    expect(out).toContain('```text')
    expect(out).toContain('x | 1 512 2048 8 64 64 0.1')
    expect(out).not.toContain('| --- |')
  })

  it('flags a block of numbers that looks like a flattened table', () => {
    const text =
      'Model A 25.2 21.2 24.6 27.2 14.1 19.9 Model B 28.3 33.7 26.2 30.4 20.6 38.6 Model C 32.6 39.2 29.7 40.6 21.0 39.5'
    expect(looksFlattenedTable(text)).toBe(true)
    expect(
      looksFlattenedTable('We trained for 300 epochs on 8 GPUs. The result was good. See Table 2 for details.')
    ).toBe(false)
    expect(
      looksFlattenedTable('A normal paragraph of prose with no numbers at all, written in sentences. It goes on.')
    ).toBe(false)
    const out = pagesToMarkdown([page([run(text, 50, 700, 10)])], [], { pageMarkers: false }).markdown
    expect(out).toContain('flattened into running text')
  })
})
