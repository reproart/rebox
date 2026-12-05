import { describe, expect, it } from 'vitest'
import { CHUNK_MAX, chunkDocument, SPLIT_ABOVE, splitSections } from './chunker'

describe('splitSections', () => {
  it('builds heading paths and ignores "#" inside code fences', () => {
    const md = [
      'intro text',
      '# Guide',
      'g',
      '## Install',
      'i',
      '```sh',
      '# not a heading',
      '```',
      '### Linux',
      'l',
      '## Usage',
      'u',
    ].join('\n')
    expect(splitSections(md).map((s) => s.path)).toEqual([
      '',
      'Guide',
      'Guide › Install',
      'Guide › Install › Linux',
      'Guide › Usage',
    ])
    expect(splitSections(md)[2].body).toContain('# not a heading')
  })
})

describe('chunkDocument', () => {
  const para = (n: number, word = 'слово') => Array.from({ length: n }, (_, i) => `${word}${i}`).join(' ') + '.'

  it('keeps small sections whole and records the section on every chunk', () => {
    const md = '# Борщ\nСвёклу натереть.\n\n# Рига\nОснована в 1201 году.'
    const chunks = chunkDocument(md, 'notes.md')
    expect(chunks.map((c) => [c.section, c.sectionIndex, c.text])).toEqual([
      ['Борщ', 0, 'Свёклу натереть.'],
      ['Рига', 1, 'Основана в 1201 году.'],
    ])
    expect(chunks[0].embedText).toBe('notes.md › Борщ\nСвёклу натереть.')
  })

  it('packs paragraphs near the target size, adds overlap only to embedText', () => {
    const md = `# Long\n${Array.from({ length: 12 }, () => para(30)).join('\n\n')}`
    const chunks = chunkDocument(md)
    expect(chunks.length).toBeGreaterThan(3)
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(CHUNK_MAX)
    // texts do not overlap: joining them gives back every paragraph exactly once
    const joined = chunks.map((c) => c.text).join('\n\n')
    expect(joined.match(/слово0\./g)?.length ?? 0).toBe(0)
    expect(joined.split('слово29.').length - 1).toBe(12)
    expect(chunks[1].embedText.startsWith('Long\n')).toBe(true)
    expect(chunks[1].embedText.length).toBeGreaterThan(chunks[1].text.length + 'Long\n'.length)
  })

  it('splits an oversized paragraph into balanced pieces (no runts)', () => {
    const big = Array.from({ length: 80 }, (_, i) => `Sentence number ${i} is here.`).join(' ')
    const sizes = chunkDocument(`# S\n${big}`).map((c) => c.text.length)
    expect(sizes.length).toBeGreaterThan(1)
    expect(Math.min(...sizes) / Math.max(...sizes)).toBeGreaterThan(0.6)
  })

  it('keeps a code block whole up to SPLIT_ABOVE, splits it beyond', () => {
    const code = (chars: number) =>
      [
        '```',
        ...Array.from({ length: Math.ceil(chars / 40) }, (_, i) => `const line${i} = ${'x'.repeat(20)};`),
        '```',
      ].join('\n')
    const whole = chunkDocument(`# C\n${code(CHUNK_MAX + 100)}`)
    expect(whole).toHaveLength(1)
    const split = chunkDocument(`# C\n${code(SPLIT_ABOVE * 2)}`)
    expect(split.length).toBeGreaterThan(1)
  })

  it('handles plain text without headings', () => {
    const chunks = chunkDocument('just some text\n\nand more')
    expect(chunks).toHaveLength(1)
    expect(chunks[0].section).toBe('')
  })

  describe('Markdown tables', () => {
    const table = (rows: number) =>
      [
        '| Name | Qty | Price |',
        '| --- | ---: | ---: |',
        ...Array.from({ length: rows }, (_, i) => `| Item number ${i} | ${i * 10} | ${i * 1.5} |`),
      ].join('\n')

    it('keeps a table of moderate size in one chunk with its header', () => {
      const chunks = chunkDocument(`# T\nBefore.\n\n${table(30)}\n\nAfter.`)
      const withTable = chunks.filter((c) => c.text.includes('| Name | Qty | Price |'))
      expect(withTable).toHaveLength(1)
      expect(withTable[0].text).toContain('| Item number 29 |')
    })

    it('cuts a long table by rows, and each later piece is embedded with the header', () => {
      const chunks = chunkDocument(`# T\n${table(200)}`)
      expect(chunks.length).toBeGreaterThan(2)
      for (const c of chunks.slice(1)) {
        expect(c.embedText).toContain('| Name | Qty | Price |')
        expect(c.text).not.toContain('| Name | Qty | Price |') // the header is not repeated in the text itself
        expect(c.text.split('\n').every((l) => l.startsWith('| Item number'))).toBe(true)
      }
      const rows = chunks.flatMap((c) => c.text.split('\n')).filter((l) => l.startsWith('| Item number'))
      expect(rows).toHaveLength(200) // no row lost or repeated
      expect(chunks.every((c) => c.text.length <= CHUNK_MAX)).toBe(true)
    })
  })
})
