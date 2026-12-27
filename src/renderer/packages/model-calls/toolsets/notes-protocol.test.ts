import { cleanNotes } from '@shared/notes'
import { NOTES_PROTOCOL_SYSTEM, PROTOCOL_SEARCH_PARAMETERS, pyJson } from '@shared/notes-protocol'
import { describe, expect, it, vi } from 'vitest'
import { getNotesProtocolToolSet } from './notes-protocol'

// biome-ignore lint/suspicious/noExplicitAny: the tool's execute signature is generic
const run = (t: any, input: unknown) => t.execute(input, { toolCallId: 't', messages: [] })

describe('the shared-notes protocol as the model’s tools', () => {
  it('offers exactly its two tools, its block word for word, and its own JSON schema', () => {
    const set = getNotesProtocolToolSet(async () => '{}')
    expect(Object.keys(set.tools)).toEqual(['search_notes', 'read_note'])
    expect(set.description).toBe(`\n\n${NOTES_PROTOCOL_SYSTEM}`)
    // biome-ignore lint/suspicious/noExplicitAny: the schema object of the ai package
    expect((set.tools.search_notes.inputSchema as any).jsonSchema).toEqual(PROTOCOL_SEARCH_PARAMETERS)
  })

  it('hands each call to the main process and gives back its JSON text as it is', async () => {
    const call = vi.fn(async (name: string) => `{"results": [], "tool": "${name}"}`)
    const set = getNotesProtocolToolSet(call)
    expect(await run(set.tools.search_notes, { query: 'страховка', tags: ['#дом'] })).toBe(
      '{"results": [], "tool": "search_notes"}'
    )
    expect(call).toHaveBeenCalledWith('search_notes', { query: 'страховка', tags: ['#дом'] })
    await run(set.tools.read_note, { id: 'Дом/Страховка.md' })
    expect(call).toHaveBeenLastCalledWith('read_note', { id: 'Дом/Страховка.md' })
  })
})

describe('the notes saved in the app, through the same two tools', () => {
  const notes = cleanNotes([
    {
      id: 'a',
      text: 'Промпт для ревью кода: проверь ошибки и стиль #prompt',
      createdAt: Date.UTC(2026, 11, 20),
    },
    { id: 'b', text: 'Ставка аренды 1450 евро #работа #done', createdAt: Date.UTC(2026, 11, 10) },
  ])
  const folderAnswer = (results: unknown[]) => async () => pyJson({ results })
  const folderHit = {
    id: 'Дом/План.md',
    title: 'План',
    folder: 'Дом',
    date: '2026-12-25',
    tags: [],
    section: '',
    text: 'план',
    written_by: ['the user'],
    matched_by: 'meaning',
    relevance: 0.6,
  }

  it('are found by words after the folder’s hits, in the protocol’s shape, with rebox: ids', async () => {
    const set = getNotesProtocolToolSet(folderAnswer([folderHit]), () => notes)
    const out = JSON.parse(await run(set.tools.search_notes, { query: 'промпт ревью' }))
    expect(out.results.map((r: { id: string }) => r.id)).toEqual(['Дом/План.md', 'rebox:a'])
    expect(out.results[1]).toMatchObject({
      title: 'Промпт для ревью кода: проверь ошибки и стиль #prompt',
      folder: 'Rebox',
      tags: ['prompt'],
      section: '',
      written_by: ['the user'],
      matched_by: 'words',
    })
  })

  it('by exact text and by tags, newest first with the folder’s, within the limit', async () => {
    const set = getNotesProtocolToolSet(folderAnswer([folderHit]), () => notes)
    const exact = JSON.parse(await run(set.tools.search_notes, { exact: '1450' }))
    expect(exact.results.map((r: { id: string }) => r.id)).toEqual(['Дом/План.md', 'rebox:b'])
    expect(exact.results[1]).toMatchObject({ matched_by: 'exact', matches: 1 })
    const tagged = JSON.parse(await run(set.tools.search_notes, { tags: ['#работа', '-#done'] }))
    expect(tagged.results.map((r: { id: string }) => r.id)).toEqual(['Дом/План.md'])
    const one = JSON.parse(await run(set.tools.search_notes, { exact: 'а', limit: 1 }))
    expect(one.results).toHaveLength(1)
  })

  it('turn nothing found into found, and read_note reads them without asking the main process', async () => {
    const call = vi.fn(async () =>
      pyJson({ results: [], note: 'Nothing found. Try other words, the other language, exact text or a tag.' })
    )
    const set = getNotesProtocolToolSet(call, () => notes)
    const out = JSON.parse(await run(set.tools.search_notes, { exact: 'Ставка' }))
    expect(out).not.toHaveProperty('note')
    expect(out.results[0].id).toBe('rebox:b')
    const read = JSON.parse(await run(set.tools.read_note, { id: 'rebox:b' }))
    expect(read).toMatchObject({ id: 'rebox:b', folder: 'Rebox', tags: ['done', 'работа'], text: notes[1].text })
    expect(call).toHaveBeenCalledTimes(1)
    expect(JSON.parse(await run(set.tools.read_note, { id: 'rebox:zz' }))).toEqual({
      error: "No note 'rebox:zz': use an id from search_notes.",
    })
  })
})
