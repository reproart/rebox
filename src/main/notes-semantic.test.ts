// @vitest-environment node
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { extractTags } from '../shared/tags'
import { NotesFolder } from './notes-folder'
import { type Encoder, NotesSearchIndex } from './notes-semantic'

/** Words that mean the same share a dimension: a stand-in for a model that knows synonyms */
const GROUPS = [
  ['soup', 'borscht', 'суп', 'борщ'],
  ['car', 'vehicle', 'машина', 'авто'],
  ['money', 'budget', 'деньги', 'бюджет'],
]
const encoder: Encoder = (text) => {
  const v = new Float32Array(GROUPS.length)
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const g = GROUPS.findIndex((group) => group.includes(word))
    if (g >= 0) v[g] += 1
  }
  const norm = Math.hypot(...v)
  return norm ? v.map((x) => x / norm) : v
}

let dir: string
let folder: NotesFolder
const put = async (rel: string, text: string, sec?: number) => {
  const abs = path.join(dir, rel)
  await mkdir(path.dirname(abs), { recursive: true })
  await writeFile(abs, text)
  if (sec) await utimes(abs, sec, sec)
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'notes-sem-'))
  folder = new NotesFolder(dir)
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('NotesSearchIndex', () => {
  it('finds a note by meaning when no word is shared, and says what it matched by', async () => {
    await put('food.md', '# Рецепт\n\nборщ со сметаной')
    await put('cars.md', '# Garage\n\nthe vehicle needs oil')
    const index = new NotesSearchIndex(folder, async () => encoder)
    const { hits, mode } = await index.search('soup', { limit: 3 })
    expect(mode).toBe('meaning')
    expect(hits.map((h) => h.id)).toEqual(['food.md'])
    expect(hits[0]).toMatchObject({ matchedBy: 'meaning', name: 'food' })
    expect(hits[0].relevance).toBeGreaterThan(0.35)
  })

  it('finds the part of a long note that matches, with its heading', async () => {
    await put('long.md', `# Дом\n\n## Бюджет\n\nпланы на деньги\n\n## Машина\n\nтехосмотр у авто в марте`)
    const index = new NotesSearchIndex(folder, async () => encoder)
    const { hits } = await index.search('vehicle')
    expect(hits[0].section).toContain('Машина')
    expect(hits[0].text).toContain('техосмотр')
    expect(hits[0].text).not.toContain('планы на деньги')
  })

  it('returns nothing for an unrelated question instead of the least bad note', async () => {
    await put('food.md', 'борщ со сметаной')
    const index = new NotesSearchIndex(folder, async () => encoder)
    expect((await index.search('quantum physics')).hits).toEqual([])
  })

  it('without the model compares words only, and finds what has all the words', async () => {
    await put('a.md', 'Договор аренды: ставка 1450 евро')
    await put('b.md', 'Рецепт борща')
    const index = new NotesSearchIndex(folder, async () => null)
    const { hits, mode } = await index.search('ставка аренды')
    expect(mode).toBe('words')
    expect(hits.map((h) => h.id)).toEqual(['a.md'])
    expect((await index.search('soup')).hits).toEqual([])
  })

  it('sees changed, new and deleted files at the next search, and every chosen tag must be on the note', async () => {
    await put('a.md', 'борщ #еда #срочно', 1000)
    const index = new NotesSearchIndex(folder, async () => encoder, extractTags)
    expect((await index.search('soup')).hits.map((h) => h.id)).toEqual(['a.md'])
    await put('b.md', 'суп из свёклы #еда')
    expect((await index.search('soup', { tags: ['еда'] })).hits.map((h) => h.id).sort()).toEqual(['a.md', 'b.md'])
    expect((await index.search('soup', { tags: ['еда', 'срочно'] })).hits.map((h) => h.id)).toEqual(['a.md'])
    await put('a.md', 'теперь это машина', 5000)
    await rm(path.join(dir, 'b.md'))
    expect((await index.search('soup')).hits).toEqual([])
    expect((await index.search('vehicle')).hits.map((h) => h.id)).toEqual(['a.md'])
  })

  it('upgrades a words-only index once the model is there', async () => {
    await put('food.md', 'борщ со сметаной')
    let model: Encoder | null = null
    const index = new NotesSearchIndex(folder, async () => model)
    expect((await index.search('soup')).hits).toEqual([])
    model = encoder
    expect((await index.search('soup')).hits.map((h) => h.id)).toEqual(['food.md'])
  })

  it('does not look at hidden files or outside the folder', async () => {
    await put('.secret.md', 'борщ')
    await put('.hidden/x.md', 'борщ')
    const index = new NotesSearchIndex(folder, async () => encoder)
    expect((await index.search('soup')).hits).toEqual([])
  })

  it('knows what is linked with a note and what is like it, and follows the files', async () => {
    await put('soup.md', 'борщ и суп')
    await put('stew.md', 'суп')
    await put('car.md', 'авто, рецепт в [[soup]]')
    const index = new NotesSearchIndex(folder, async () => encoder)
    expect(await index.related('soup.md')).toEqual({
      linksTo: [],
      linkedFrom: [{ id: 'car.md', text: 'авто, рецепт в [[soup]]' }],
      names: [],
      similar: ['stew.md'],
    })
    expect(await index.linkText('stew.md', 'soup.md')).toBe('[[stew]]')
    // a linked note is known already: it is not proposed again
    await put('soup.md', 'борщ и суп\n\n[[stew]]', 2000)
    await rm(path.join(dir, 'car.md'))
    expect(await index.related('soup.md')).toMatchObject({ linksTo: ['stew.md'], linkedFrom: [], similar: [] })
    expect(await index.related('car.md')).toBeNull()
  })

  it('reads the links without the model, which likeness needs', async () => {
    await put('a.md', '[[b]]')
    await put('b.md', 'x')
    const index = new NotesSearchIndex(folder, async () => null)
    expect(await index.related('a.md')).toMatchObject({ linksTo: ['b.md'], similar: null })
  })
})
