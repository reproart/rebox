import { describe, expect, it } from 'vitest'
import { buildLines, cleanText, joinLines, type PageText, pagesToMarkdown, splitNumberedClauses } from './layout'

// helper: a line of text as one run at (x, y), ~0.5em per character
const run = (str: string, x: number, y: number, fontSize = 10) => ({
  str,
  x,
  y,
  width: str.length * fontSize * 0.5,
  fontSize,
})
const page = (runs: ReturnType<typeof run>[], width = 600, height = 800): PageText => ({ width, height, runs })

describe('lines and paragraphs', () => {
  it('joins runs on one baseline and splits at a wide gap', () => {
    const lines = buildLines(page([run('Hello', 50, 700), run('world', 80, 700.4), run('far away', 400, 700)]), 1)
    expect(lines.map((l) => l.text)).toEqual(['Hello world', 'far away'])
  })

  it('glues hyphenated line breaks, keeps real hyphens', () => {
    expect(joinLines(['инвер-', 'сия управления'])).toBe('инверсия управления')
    // known ambiguity: "three-" + "and" also glues ("threeand"); a line break alone cannot tell
    expect(joinLines(['Coca-', 'Cola'])).toBe('Coca- Cola')
  })

  it('splits paragraphs at larger vertical gaps', () => {
    const md = pagesToMarkdown(
      [page([run('First line', 50, 700), run('second line.', 50, 688), run('New paragraph', 50, 650)])],
      [],
      {
        pageMarkers: false,
      }
    ).markdown
    expect(md).toBe('First line second line.\n\nNew paragraph')
  })

  it('drops control and private-use characters', () => {
    expect(cleanText('a\u0000bc')).toBe('abc')
  })
})

describe('reading order', () => {
  it('reads two columns left then right', () => {
    const runs = []
    for (let i = 0; i < 6; i++) {
      runs.push(run(`L${i} left column text`, 50, 700 - i * 12))
      runs.push(run(`R${i} right column text`, 320, 700 - i * 12))
    }
    const md = pagesToMarkdown([page(runs)], [], { pageMarkers: false }).markdown
    expect(md.indexOf('L5')).toBeLessThan(md.indexOf('R0'))
  })
})

describe('running headers and page numbers', () => {
  it('removes text repeated at the page edge and bare page numbers', () => {
    const pages = [1, 2, 3, 4].map((n) =>
      page([run('ACME Annual Report 2026', 50, 780), run(`Body text of page ${n}.`, 50, 400), run(String(n), 300, 20)])
    )
    const md = pagesToMarkdown(pages).markdown
    expect(md).not.toContain('ACME Annual Report')
    expect(md).not.toMatch(/^\d$/m)
    expect(md).toContain('[page 3]\n\nBody text of page 3.')
  })
})

describe('headings', () => {
  it('uses the PDF outline when titles match (numbering ignored), with depth as level', () => {
    const p = page([
      run('1. Introduction', 50, 700, 12),
      run('Some body text here.', 50, 680),
      run('1.1 Background', 50, 650, 11),
      run('More body text.', 50, 630),
    ])
    const md = pagesToMarkdown(
      [p],
      [
        { title: 'Introduction', depth: 0, page: 1 },
        { title: 'Background', depth: 1, page: 1 },
      ]
    ).markdown
    expect(md).toContain('# 1. Introduction')
    expect(md).toContain('## 1.1 Background')
  })

  it('falls back to font size when there is no outline', () => {
    const p = page([
      run('Big Title', 50, 740, 20),
      run('Section A', 50, 700, 14),
      ...Array.from({ length: 5 }, (_, i) => run('Plain body text that is long enough.', 50, 680 - i * 12)),
    ])
    const md = pagesToMarkdown([p], [], { pageMarkers: false }).markdown
    expect(md.split('\n\n').slice(0, 2)).toEqual(['# Big Title', '## Section A'])
  })

  it('turns numbered upper-case clauses into headings (contracts, licenses)', () => {
    const p = page([
      run('SOFTWARE LICENSE AGREEMENT', 50, 740),
      run('1. LICENSE. You may use the software.', 50, 700),
      run('2. NO WARRANTIES. The software is provided as is.', 50, 670),
    ])
    const md = pagesToMarkdown([p], [], { pageMarkers: false }).markdown
    expect(md).toBe(
      '# SOFTWARE LICENSE AGREEMENT\n\n## 1. LICENSE\n\nYou may use the software.\n\n## 2. NO WARRANTIES\n\nThe software is provided as is.'
    )
    expect(splitNumberedClauses([])).toEqual([])
  })
})

describe('scanned detection input', () => {
  it('reports no text for pages without runs', () => {
    expect(pagesToMarkdown([page([]), page([])]).textChars).toBe(0)
  })
})
