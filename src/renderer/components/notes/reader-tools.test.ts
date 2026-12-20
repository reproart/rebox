// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { collectMatches, documentHeadings, READER_FONT_DEFAULT, stepFontSize } from './reader-tools'

describe('documentHeadings', () => {
  it('lists the headings with their levels, without the marks of Markdown', () => {
    expect(documentHeadings('# Title\n\ntext\n\n## **Part** one ##\n### [Link](http://x.y) `code`')).toEqual([
      { level: 1, text: 'Title' },
      { level: 2, text: 'Part one' },
      { level: 3, text: 'Link code' },
    ])
  })

  it('skips code blocks and the front matter, and lines that are not headings', () => {
    const text =
      '---\ntitle: x\n# not a heading\n---\n# Real\n```sh\n# comment\n```\n~~~~\n```\n# still code\n~~~~\n#hashtag\n####### seven\n## After'
    expect(documentHeadings(text).map((h) => h.text)).toEqual(['Real', 'After'])
  })

  it('is empty for a text without headings', () => {
    expect(documentHeadings('just text\n\nmore')).toEqual([])
  })
})

describe('collectMatches', () => {
  it('finds every place, whatever the case, across the elements', () => {
    const root = document.createElement('div')
    root.innerHTML = '<p>Modbus is simple. MODBUS again</p><p>and <b>modbus</b></p>'
    const found = collectMatches(root, 'modbus')
    expect(found.length).toBe(3)
    expect(found.map((r) => r.toString())).toEqual(['Modbus', 'MODBUS', 'modbus'])
  })

  it('finds nothing for an empty query or a missing word', () => {
    const root = document.createElement('div')
    root.textContent = 'text'
    expect(collectMatches(root, '')).toEqual([])
    expect(collectMatches(root, 'zzz')).toEqual([])
  })
})

describe('stepFontSize', () => {
  it('goes up and down the list, and stops at the ends', () => {
    expect(stepFontSize(READER_FONT_DEFAULT, 1)).toBe(18)
    expect(stepFontSize(READER_FONT_DEFAULT, -1)).toBe(16)
    expect(stepFontSize(14, -1)).toBe(14)
    expect(stepFontSize(28, 1)).toBe(28)
    // 19 is not on the list: it counts as the nearest size (18, the first of two), so one step up is 20
    expect(stepFontSize(19, 1)).toBe(20)
  })
})
