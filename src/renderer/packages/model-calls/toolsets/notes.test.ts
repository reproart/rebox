import { cleanNotes } from '@shared/notes'
import { describe, expect, it } from 'vitest'
import { hasDataTools } from '../tool-kinds'
import { getNotesToolSet } from './notes'

const notes = cleanNotes([
  {
    id: 'a',
    text: 'Договор аренды: ставка 1450 евро #работа',
    createdAt: Date.UTC(2026, 11, 10),
    source: { sessionId: 's', sessionName: 'Аренда' },
  },
  { id: 'b', text: 'Рецепт борща #личное', createdAt: Date.UTC(2026, 11, 1) },
])

// biome-ignore lint/suspicious/noExplicitAny: the tool's execute signature is generic
const run = (t: any, input: unknown) => t.execute(input, { toolCallId: 't', messages: [] })

describe('the notes the model may search', () => {
  it('are explained in the request: what they are, when to look, and that a note may be out of date', () => {
    const set = getNotesToolSet(() => notes)
    expect(Object.keys(set.tools).sort()).toEqual(['read_note', 'search_notes'])
    expect(set.description).toContain("The user's notes")
    expect(set.description).toContain('may be out of date')
    expect(set.description).toContain('Do not search the notes for questions that do not point to them')
  })

  it('are searched by keywords, and by a tag', async () => {
    const set = getNotesToolSet(async () => notes)
    const found = await run(set.tools.search_notes, { query: 'аренды ставка' })
    expect(found.results[0]).toMatchObject({ id: 'a', tags: ['работа'], chat: 'Аренда' })
    const tagged = await run(set.tools.search_notes, { tag: 'личное' })
    expect(tagged.results.map((r: { id: string }) => r.id)).toEqual(['b'])
  })

  it('say so when nothing is found or there are no notes', async () => {
    const set = getNotesToolSet(() => notes)
    expect((await run(set.tools.search_notes, { query: 'квантовая физика' })).note).toMatch(/Nothing found/)
    expect(await run(getNotesToolSet(() => []).tools.search_notes, { query: 'x' })).toEqual({
      results: [],
      note: 'The user has no saved notes.',
    })
  })

  it('are read whole by id, with the date and the chat, and a wrong id is explained', async () => {
    const set = getNotesToolSet(() => notes)
    expect(await run(set.tools.read_note, { id: 'a' })).toBe(
      'Note of 2026-12-10, from the chat "Аренда":\n\nДоговор аренды: ставка 1450 евро #работа'
    )
    expect(await run(set.tools.read_note, { id: 'zzz' })).toMatch(/No such note/)
  })

  it("count as the user's own memory, not as outside data", () => {
    expect(hasDataTools(['search_notes', 'read_note'])).toBe(false)
  })
})
