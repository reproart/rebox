// @vitest-environment node
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  NOTES_PROTOCOL_SYSTEM,
  PROTOCOL_READ_PARAMETERS,
  PROTOCOL_SEARCH_PARAMETERS,
  pyJson,
} from '../shared/notes-protocol'
import { extractTags } from '../shared/tags'
import { splitAnnotations, writersOf } from './note-annotations'
import { NotesFolder } from './notes-folder'
import { notesProtocolCall, protocolTags } from './notes-protocol'
import { type Encoder, NotesSearchIndex } from './notes-semantic'

const GROUPS = [
  ['soup', 'borscht', 'суп', 'борщ'],
  ['car', 'vehicle', 'машина', 'авто', 'oil'],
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

/** A text with an authorship block: spans of [who, start, count] in characters */
const annotated = (text: string, spans: [string, number, number][]) => {
  const digest = createHash('sha256').update(text).digest('hex').slice(0, 32)
  return `${text}\n---\nAnnotations: 0,${[...text].length} SHA-256 ${digest}\n${spans.map(([w, s, c]) => `${w}: ${s},${c}`).join('\n')}\n...\n`
}

let dir: string
let folder: NotesFolder
let index: NotesSearchIndex
const put = async (rel: string, text: string, sec?: number) => {
  const abs = path.join(dir, rel)
  await mkdir(path.dirname(abs), { recursive: true })
  await writeFile(abs, text)
  if (sec) await utimes(abs, sec, sec)
}
const call = async (name: string, args: unknown) => JSON.parse(await notesProtocolCall(folder, index, name, args))

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'notes-protocol-'))
  folder = new NotesFolder(dir)
  index = new NotesSearchIndex(folder, async () => encoder, extractTags)
  await put(
    'Дом/Страховка квартиры.md',
    '# Страховка квартиры\n\nПолис №AB-1234, продлевать до 15 марта. #дом #learn\n',
    1_800_000_000
  )
  await put('Кухня/Борщ.md', '# Борщ\n\n## Рецепт\n\nборщ со сметаной, варить 2 часа. #food\n', 1_800_000_100)
  const router = '# Router\n\nThe home router is a Keenetic Giga.\nThe guest password rotates monthly.\n'
  const start = [...router].length - [...'The guest password rotates monthly.\n'].length
  await put('Tech/Router.md', annotated(router, [['&Hermes', start, 35]]), 1_800_000_200)
  await put('Old/Car.md', '# Car\n\nSold the vehicle. #car #done\n', 1_700_000_000)
  await put(`${'Дом'}/${'Счётчики й'.normalize('NFD')}.md`, '# Счётчики\n\nВода до 25-го.\n', 1_800_000_050)
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('the protocol (identical to gb10-repo native/train/notes/protocol.py)', () => {
  it('has its block and schemas word for word', () => {
    expect(NOTES_PROTOCOL_SYSTEM.startsWith('## Shared notes\nYou and the user keep a shared library of notes')).toBe(
      true
    )
    expect(NOTES_PROTOCOL_SYSTEM).toContain('search_notes finds notes by meaning and words (query)')
    expect(Object.keys(PROTOCOL_SEARCH_PARAMETERS.properties)).toEqual(['query', 'exact', 'tags', 'limit'])
    expect(PROTOCOL_READ_PARAMETERS.required).toEqual(['id'])
  })

  it('writes JSON as Python does', () => {
    expect(pyJson({ results: [{ id: 'a', n: 1, r: 0.512, t: ['x', 'y'] }], note: 'ё' })).toBe(
      '{"results": [{"id": "a", "n": 1, "r": 0.512, "t": ["x", "y"]}], "note": "ё"}'
    )
  })
})

describe('search_notes', () => {
  it('finds by meaning, in the protocol’s shape', async () => {
    const out = await call('search_notes', { query: 'суп' })
    const hit = out.results[0]
    expect(hit).toMatchObject({
      id: 'Кухня/Борщ.md',
      title: 'Борщ',
      folder: 'Кухня',
      tags: ['food'],
      section: 'Борщ › Рецепт',
      written_by: ['the user'],
      matched_by: 'meaning',
    })
    expect(hit.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(hit.text).toContain('сметаной')
    expect(hit.relevance).toBeGreaterThan(0.35)
  })

  it('finds exact text, case ignored, with the place and how often', async () => {
    const hit = (await call('search_notes', { exact: 'ab-1234' })).results[0]
    expect(hit).toMatchObject({
      id: 'Дом/Страховка квартиры.md',
      matched_by: 'exact',
      matches: 1,
      section: 'Страховка квартиры',
    })
    expect(hit.text).toContain('AB-1234')
  })

  it('lists by tags alone, newest first, and leaves out -#tags', async () => {
    expect((await call('search_notes', { tags: ['#car'] })).results.map((r: { id: string }) => r.id)).toEqual([
      'Old/Car.md',
    ])
    expect((await call('search_notes', { tags: ['#car', '-#done'] })).results).toEqual([])
    expect((await call('search_notes', { tags: '#learn' })).results[0].id).toBe('Дом/Страховка квартиры.md')
  })

  it('searches by meaning within the notes that hold the exact text', async () => {
    const out = await call('search_notes', { query: 'vehicle', exact: 'Sold' })
    expect(out.results.map((r: { id: string }) => r.id)).toEqual(['Old/Car.md'])
  })

  it('says what to try when nothing is found, and what to give', async () => {
    const none = await call('search_notes', { exact: 'nothing like this' })
    expect(none).toEqual({
      results: [],
      note: 'Nothing found. Try other words, the other language, exact text or a tag.',
    })
    expect(await call('search_notes', {})).toEqual({ error: 'Give query, exact or tags.' })
  })

  it('names who wrote a piece: the user, or Hermes from the authorship block', async () => {
    const hit = (await call('search_notes', { exact: 'guest password' })).results[0]
    expect(hit.id).toBe('Tech/Router.md')
    expect(hit.written_by).toEqual(['the user', 'Hermes'])
    expect(hit.text).not.toContain('Annotations')
  })
})

describe('read_note', () => {
  it('reads by id, by title, NFC whatever the file name, without the authorship block', async () => {
    const note = await call('read_note', { id: 'Tech/Router.md' })
    expect(note).toMatchObject({
      id: 'Tech/Router.md',
      title: 'Router',
      folder: 'Tech',
      written_by: ['the user', 'Hermes'],
    })
    expect(note.text).not.toContain('Annotations')
    expect((await call('read_note', { id: 'борщ' })).id).toBe('Кухня/Борщ.md')
    const nfd = await call('read_note', { id: 'Дом/Счётчики й.md' })
    expect(nfd.id).toBe('Дом/Счётчики й.md'.normalize('NFC'))
  })

  it('refuses an id it does not know, as the reference words it', async () => {
    expect(await call('read_note', { id: 'nope' })).toEqual({ error: "No note 'nope': use an id from search_notes." })
    expect(await call('read_note', { id: '../../etc/passwd' })).toHaveProperty('error')
    expect(await call('delete_note', {})).toEqual({ error: "Unknown tool 'delete_note'." })
  })
})

describe('the parts', () => {
  it('tags as the protocol reads them', () => {
    expect([...protocolTags('#a b #c-d `#code` #12 (#e)\n```\n#fenced\n```')].sort()).toEqual(['a', 'c-d', 'e'])
    // the tag in the name of a linked note is that note's own
    expect([...protocolTags('see [[Политика #personal]] #work')]).toEqual(['work'])
  })

  it('an authorship block whose hash does not match counts as the user’s, and is still cut', () => {
    const raw =
      '# T\n\nSome text.\n\n---\nAnnotations: 0,10 SHA-256 0123456789abcdef0123456789abcdef\n&Hermes: 0,5\n...\n'
    const note = splitAnnotations(raw)
    expect(note.authors).toBeNull()
    expect(note.text).toBe('# T\n\nSome text.\n')
    expect(writersOf(note, 'Some text.')).toEqual(['the user'])
  })
})
