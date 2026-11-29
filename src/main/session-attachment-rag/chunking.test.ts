import { describe, expect, it } from 'vitest'
import { chunkStructuredDocument, mergeTinyPieces } from './chunking'

describe('session attachment structured chunking', () => {
  it('starts a new parent at each section, so every parent carries its own sectionPath', async () => {
    const md = ['## Рецепт борща', 'Свёклу натереть.', '', '## История Риги', 'Рига основана в 1201 году.'].join('\n')
    const { parents, children } = await chunkStructuredDocument(md)
    expect(parents.map((p) => [p.sectionPath, p.text.split('\n')[0]])).toEqual([
      ['Рецепт борща', '## Рецепт борща'],
      ['История Риги', '## История Риги'],
    ])
    for (const child of children) {
      expect(parents[child.parentOrder].sectionPath).toBe(child.sectionPath)
    }
  })

  it('keeps a heading together with the text after it (no heading-only chunks)', async () => {
    const md = ['## Рецепт борща', '', 'Свёклу натереть.', '', 'Подавать со сметаной.'].join('\n')
    const { children } = await chunkStructuredDocument(md)
    expect(children.every((c) => c.rawText.replace(/^## .*$/m, '').trim().length > 0)).toBe(true)
    expect(children[0].rawText).toContain('## Рецепт борща\nСвёклу натереть.')
  })

  it('still splits one long section into several parents', async () => {
    const para = 'Слово '.repeat(120).trim()
    const md = ['## Длинный раздел', ...Array.from({ length: 12 }, () => `${para}.\n`)].join('\n')
    const { parents } = await chunkStructuredDocument(md)
    expect(parents.length).toBeGreaterThan(1)
    expect(new Set(parents.map((p) => p.sectionPath))).toEqual(new Set(['Длинный раздел']))
  })

  it('glues tiny pieces (a lone heading) to their neighbour', () => {
    const long = 'x'.repeat(100)
    expect(mergeTinyPieces(['## Рецепт борща', long, long])).toEqual([`## Рецепт борща\n${long}`, long])
    expect(mergeTinyPieces([long, 'хвост'])).toEqual([`${long}\nхвост`])
    expect(mergeTinyPieces(['коротко'])).toEqual(['коротко'])
  })

  it('a long paragraph under a heading does not leave a heading-only child', async () => {
    const md = ['## Рецепт борща', '', 'Слово '.repeat(150).trim() + '.'].join('\n')
    const { children } = await chunkStructuredDocument(md)
    expect(children.every((c) => c.rawText.length >= 80)).toBe(true)
  })
})
