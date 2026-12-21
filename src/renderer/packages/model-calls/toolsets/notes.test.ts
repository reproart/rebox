import { cleanNotes } from '@shared/notes'
import { beforeEach, describe, expect, it } from 'vitest'
import { hasDataTools } from '../tool-kinds'
import { type FolderNotesAccess, getNotesToolSet } from './notes'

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

describe('the notes folder', () => {
  const calls: string[] = []
  const folder = (over: Partial<FolderNotesAccess> = {}): FolderNotesAccess => ({
    canWrite: true,
    folderName: 'iA Writer',
    search: async (query, tag) => {
      calls.push(`search:${query}:${tag ?? ''}`)
      return {
        mode: 'meaning',
        results: [
          {
            note: {
              id: 'Work/plan.md',
              name: 'plan',
              folder: 'Work',
              mtimeMs: Date.UTC(2026, 11, 12),
              size: 5,
              preview: 'x',
              more: false,
              tags: ['работа'],
            },
            section: 'Бюджет',
            snippet: 'планы на деньги',
            relevance: 0.5,
            matchedBy: 'meaning',
          },
        ],
      }
    },
    read: async (path) => ({ text: `text of ${path}`, mtimeMs: 100 }),
    create: async (text) => {
      calls.push(`create:${text}`)
      return 'New.md'
    },
    write: async (path, text, expected) => {
      calls.push(`write:${path}:${text}:${expected}`)
      return { ok: true, mtimeMs: 200 }
    },
    confirm: async (change) => {
      calls.push(`confirm:${change.action}:${change.file}`)
      return true
    },
    ...over,
  })
  beforeEach(() => {
    calls.length = 0
  })

  it('adds the folder to the instructions, and the two writing tools only with it and only where someone watches', () => {
    expect(Object.keys(getNotesToolSet(() => notes).tools).sort()).toEqual(['read_note', 'search_notes'])
    const set = getNotesToolSet(() => notes, folder())
    expect(Object.keys(set.tools).sort()).toEqual(['create_note', 'edit_note', 'read_note', 'search_notes'])
    expect(set.description).toContain('iA Writer')
    expect(set.description).toContain('the user is asked each time')
    const readOnly = getNotesToolSet(() => notes, folder({ canWrite: false }))
    expect(Object.keys(readOnly.tools).sort()).toEqual(['read_note', 'search_notes'])
    expect(readOnly.description).not.toContain('create_note')
  })

  it('searches the saved notes and the folder together; a file note has the file: id', async () => {
    const set = getNotesToolSet(() => notes, folder())
    const found = await run(set.tools.search_notes, { query: 'деньги' })
    expect(found.results.map((r: { id: string }) => r.id)).toEqual(expect.arrayContaining(['file:Work/plan.md']))
    expect(found.results.find((r: { id: string }) => r.id === 'file:Work/plan.md')).toMatchObject({
      source: 'folder',
      section: 'Бюджет',
      snippet: 'планы на деньги',
      date: '2026-12-12',
    })
    const only = await run(set.tools.search_notes, { query: 'деньги', where: 'folder' })
    expect(only.results).toHaveLength(1)
    calls.length = 0
    const rebox = await run(set.tools.search_notes, { query: 'борща', where: 'rebox' })
    expect(rebox.results.map((r: { id: string }) => r.id)).toEqual(['b'])
    expect(calls).toEqual([])
  })

  it('says why when the folder cannot be searched, and still returns the saved notes', async () => {
    const set = getNotesToolSet(
      () => notes,
      folder({
        search: async () => {
          throw new Error('No notes folder is chosen')
        },
      })
    )
    const found = await run(set.tools.search_notes, { query: 'аренды ставка' })
    expect(found.results[0].id).toBe('a')
    expect(found.note).toMatch(/could not be searched: No notes folder/)
  })

  it('reads a file note whole by its file: id', async () => {
    const set = getNotesToolSet(() => notes, folder())
    expect(await run(set.tools.read_note, { id: 'file:Work/plan.md' })).toBe(
      'Note file Work/plan.md:\n\ntext of Work/plan.md'
    )
  })

  it('writes only after the user agrees, and never after a no', async () => {
    const set = getNotesToolSet(() => notes, folder())
    expect(await run(set.tools.create_note, { text: '# Идея' })).toEqual({ id: 'file:New.md' })
    expect(calls).toEqual(['confirm:create:(new file)', 'create:# Идея'])
    calls.length = 0
    const no = getNotesToolSet(() => notes, folder({ confirm: async () => false }))
    expect((await run(no.tools.create_note, { text: 'x' })).error).toMatch(/did not allow/)
    expect((await run(no.tools.edit_note, { id: 'file:a.md', text: 'x' })).error).toMatch(/did not allow/)
  })

  it('edits a file with the time it was read, and refuses what is not a file note or changed meanwhile', async () => {
    const set = getNotesToolSet(() => notes, folder())
    expect(await run(set.tools.edit_note, { id: 'file:a.md', text: 'new' })).toEqual({ id: 'file:a.md', saved: true })
    expect(calls).toEqual(['confirm:edit:a.md', 'write:a.md:new:100'])
    expect((await run(set.tools.edit_note, { id: 'a', text: 'x' })).error).toMatch(/Only the files/)
    const changed = getNotesToolSet(
      () => notes,
      folder({ write: async () => ({ ok: false, conflict: true, mtimeMs: 5 }) })
    )
    expect((await run(changed.tools.edit_note, { id: 'file:a.md', text: 'x' })).error).toMatch(/changed meanwhile/)
  })

  describe('the highlights of the documents', () => {
    const anchors = [
      { text: 'budget', prefix: 'the ', suffix: ' is', note: 'check this' },
      { text: 'missing words', prefix: '', suffix: '' },
    ]
    const withHighlights = () =>
      folder({
        read: async () => ({ text: 'Notes on **the budget** is a long story about money.', mtimeMs: 1 }),
        highlights: {
          list: () => [{ path: 'Work/plan.md', count: 2 }],
          get: (path) => (path === 'Work/plan.md' ? anchors : []),
        },
      })

    it('are a tool only when the reader let the model see them, and the instruction says what it is for', () => {
      expect(Object.keys(getNotesToolSet(() => notes, folder()).tools)).not.toContain('get_note_highlights')
      const set = getNotesToolSet(() => notes, withHighlights())
      expect(Object.keys(set.tools)).toContain('get_note_highlights')
      expect(set.description).toMatch(/get_note_highlights/)
    })

    it('list the files that have some, and give those of one file with the text around them and the notes', async () => {
      const set = getNotesToolSet(() => notes, withHighlights())
      expect(await run(set.tools.get_note_highlights, {})).toEqual({
        files: [{ id: 'file:Work/plan.md', highlights: 2 }],
      })
      const res = await run(set.tools.get_note_highlights, { id: 'file:Work/plan.md', context_chars: 100 })
      expect(res.totalHighlights).toBe(2)
      expect(res.passages).toEqual([
        {
          text: expect.stringContaining('Notes on the [[budget]] is a long story'),
          notes: [{ text: 'budget', note: 'check this' }],
        },
      ])
      expect(res.notFoundAnymore).toBe(1)
    })

    it('say so when there is nothing, and refuse what is not a file of the folder', async () => {
      const set = getNotesToolSet(() => notes, withHighlights())
      expect((await run(set.tools.get_note_highlights, { id: 'file:other.md' })).note).toMatch(
        /not highlighted anything/
      )
      expect((await run(set.tools.get_note_highlights, { id: 'abc' })).error).toMatch(/Only the files/)
      const none = getNotesToolSet(() => notes, folder({ highlights: { list: () => [], get: () => [] } }))
      expect((await run(none.tools.get_note_highlights, {})).note).toMatch(/not highlighted anything/)
    })
  })
})
