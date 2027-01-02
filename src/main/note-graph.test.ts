// @vitest-environment node
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { appendNoteLink, parseNoteLinks } from '../shared/note-links'
import { splitAnnotations } from './note-annotations'
import { NoteGraph } from './note-graph'

const graph = (files: Record<string, string>) =>
  new NoteGraph(Object.entries(files).map(([id, text]) => ({ id, ...parseNoteLinks(text) })))

const LIBRARY = {
  'ideya-podkasta.md': '# Идея подкаста\nСм. [[план]] и [[work/budget|бюджет]].\n',
  'план.md': 'План.\nВозвращаемся к [[Идея подкаста]].\n',
  'work/budget.md': '# Budget\n[план](../план.md) [site](https://a.com/x.md) [[Нет такой]]\n',
}

describe('NoteGraph', () => {
  it('knows a note by its file name, path and title, both ways', () => {
    const g = graph(LIBRARY)
    expect(g.linksFrom('ideya-podkasta.md')).toEqual({
      ids: ['план.md', 'work/budget.md'],
      names: [
        { name: 'план', id: 'план.md' },
        { name: 'work/budget', id: 'work/budget.md' },
      ],
    })
    expect(g.linksFrom('work/budget.md')).toEqual({ ids: ['план.md'], names: [] })
    const from = g.linksTo('план.md')
    expect(from.map((l) => l.id)).toEqual(['ideya-podkasta.md', 'work/budget.md'])
    expect(from[0].text).toContain('См. [[план]]')
    // a line of links alone says nothing
    expect(graph({ 'a.md': '[[b]] [[c]]', 'b.md': '', 'c.md': '' }).linksTo('b.md')).toEqual([{ id: 'a.md', text: '' }])
  })
  it('compares names as people do: case, ё, and the decomposed names of macOS', () => {
    const g = graph({ ['Мой чёрный май.md'.normalize('NFD')]: 'x', 'a.md': '[[мой черный май]]' })
    expect(g.linksFrom('a.md').ids).toHaveLength(1)
  })
  it('takes the nearest of two notes with one name, and writes a link that leads to the right one', () => {
    const g = graph({ 'same.md': 'root', 'work/same.md': 'work', 'work/from.md': '', 'b.md': '', 'odd [1].md': '' })
    expect(g.resolve('same', 'work/from.md')).toBe('work/same.md')
    expect(g.resolve('same', 'b.md')).toBe('same.md')
    expect(g.linkText('work/same.md', 'work/from.md')).toBe('[[same]]')
    expect(g.linkText('work/same.md', 'b.md')).toBe('[[work/same]]')
  })
  it('writes a link that is found again for any name', () => {
    const ids = ['odd [1].md', 'C#.md', 'Plans #work.md', 'deep/100% <new>.md', 'same.md', 'deep/same.md']
    for (const id of ids) {
      for (const from of ['from.md', 'other/from.md']) {
        const files = Object.fromEntries(ids.map((x) => [x, '']))
        const link = graph({ ...files, [from]: '' }).linkText(id, from)
        expect(graph({ ...files, [from]: appendNoteLink('Text', link) }).linksFrom(from).ids, link).toEqual([id])
      }
    }
  })
})

it('a link written into a file of iA Writer leaves its authors right', () => {
  const text = 'Written by a model.\n'
  const hash = createHash('sha256').update(text).digest('hex').slice(0, 32)
  const raw = `${text}\n---\nAnnotations: 0,${text.length} SHA-256 ${hash}\n&Model: 0,7\n...\n`
  const before = splitAnnotations(raw)
  const after = splitAnnotations(appendNoteLink(appendNoteLink(raw, '[[a]]'), '[[b]]'))
  expect(after.text.trim()).toBe('Written by a model.\n\n[[a]]\n\n[[b]]')
  expect(after.authors?.slice(0, 7)).toEqual(before.authors?.slice(0, 7))
  expect(after.authors?.at(-2)).toBeNull()
})
