import { describe, expect, it } from 'vitest'
import { appendNoteLink, editAboveAnnotations, linkedNoteAt, linkNoteNames, parseNoteLinks } from './note-links'
import { appendTags } from './note-ai'
import { extractTags } from './tags'

const BLOCK = '---\nAnnotations: 0,5 SHA-256 1132bf5e376a605f5beed4b204456114\n@Anna: 0,5\n...\n'

describe('links of a note', () => {
  it('are read from the text, not from code, pictures or the web', () => {
    const { title, links } = parseNoteLinks(
      '# My **plan**\nSee [[C#|sharp]] and ![x](a.md) [b](../b%20c.md#part) [w](https://a.com/x.md)\n`[[a]]` [[#part]]\n```\n[[b]]\n```\n[[d#part]]'
    )
    expect(title).toBe('My plan')
    expect(links.map((l) => [l.kind, l.target])).toEqual([
      ['wiki', 'C#'],
      ['path', '../b c.md'],
      ['wiki', 'd#part'],
    ])
    expect(links[0].context).toContain('See [[C#|sharp]]')
  })
  it('are added at the end, one after another on one line', () => {
    const one = appendNoteLink('Text\n\n', '[[a]]')
    expect(one).toBe('Text\n\n[[a]]\n')
    expect(appendNoteLink(one, '[[b]]')).toBe('Text\n\n[[a]] [[b]]\n')
    expect(appendNoteLink('', '[[a]]')).toBe('[[a]]\n')
  })
  it('do not carry the tag of the linked name into the text', () => {
    expect(extractTags('about [[Politics #personal]] #work')).toEqual(['work'])
  })
})

describe('the block of authors', () => {
  it('stays at the end and keeps what it counted in place', () => {
    const one = appendNoteLink(`Text #a\n\n${BLOCK}`, '[[x]]')
    expect(one).toBe(`Text #a\n\n[[x]]\n\n${BLOCK}`)
    // on its own line here: joined, it would stand among the counted characters
    expect(appendNoteLink(one, '[[y]]')).toBe(`Text #a\n\n[[x]]\n\n[[y]]\n\n${BLOCK}`)
    expect(editAboveAnnotations(`#one\n\n${BLOCK}`, (t) => appendTags(t, ['two']))).toBe(`#one\n\n#two\n\n${BLOCK}`)
    expect(editAboveAnnotations('#one', (t) => appendTags(t, ['two']))).toBe('#one #two')
  })
})

describe('names in the text as links', () => {
  it('lead to the notes that are known, and the lines stay the same', () => {
    const text = 'a [[plan]] [[none]]\n`[[plan]]`\n```\n[[plan]]\n```\n[[b_c #t|see]]'
    const out = linkNoteNames(text, ['plan', 'b_c #t'])
    expect(out).toBe('a [plan](#note-0) [[none]]\n`[[plan]]`\n```\n[[plan]]\n```\n[see](#note-1)')
    expect(linkedNoteAt('#note-1')).toBe(1)
    expect(linkedNoteAt('#part')).toBe(-1)
  })
})
