import { describe, expect, it } from 'vitest'
import { cleanNotes, makeNote, NOTE_TEXT_MAX, NOTES_MAX, searchNotes } from './notes'

describe('making a note', () => {
  it('trims the text, keeps where it came from, and gives nothing for an empty text', () => {
    expect(
      makeNote('  A passage\r\nwith lines  ', { sessionId: 's', sessionName: 'Chat', messageId: 'm' }, 'n1', 5)
    ).toEqual({
      id: 'n1',
      text: 'A passage\nwith lines',
      createdAt: 5,
      source: { sessionId: 's', sessionName: 'Chat', messageId: 'm' },
    })
    expect(makeNote('text', undefined, 'n2', 5)).toEqual({ id: 'n2', text: 'text', createdAt: 5 })
    expect(makeNote('  \n ', undefined, 'n3')).toBeNull()
  })

  it('cuts a text that is too long and a long chat name', () => {
    expect(makeNote('x'.repeat(NOTE_TEXT_MAX + 10), undefined, 'n')?.text).toHaveLength(NOTE_TEXT_MAX)
    expect(makeNote('a', { sessionId: 's', sessionName: 'y'.repeat(500) }, 'n')?.source?.sessionName).toHaveLength(200)
  })
})

describe('notes read back from storage or a backup', () => {
  it('keeps only valid ones, each id once, newest first', () => {
    const notes = cleanNotes([
      { id: 'a', text: 'old', createdAt: 1 },
      {
        id: 'b',
        text: 'new',
        createdAt: 9,
        updatedAt: 10,
        source: { sessionId: 's', sessionName: 'C', messageId: 'm' },
      },
      { id: 'a', text: 'duplicate', createdAt: 5 },
      { id: 'c', text: '   ', createdAt: 3 },
      { text: 'no id', createdAt: 3 },
      { id: 'd', text: 5, createdAt: 3 },
      null,
      'junk',
      { id: 'e', text: 'bad source', createdAt: 2, source: { sessionId: 1 } },
    ])
    expect(notes.map((n) => n.id)).toEqual(['b', 'e', 'a'])
    expect(notes[0]).toMatchObject({ updatedAt: 10, source: { sessionId: 's', sessionName: 'C', messageId: 'm' } })
    expect(notes[1]).not.toHaveProperty('source')
  })

  it('gives nothing for what is not a list, and at most the limit', () => {
    expect(cleanNotes(undefined)).toEqual([])
    expect(cleanNotes({ id: 'a' })).toEqual([])
    const many = Array.from({ length: NOTES_MAX + 20 }, (_, i) => ({ id: `n${i}`, text: 't', createdAt: i }))
    expect(cleanNotes(many)).toHaveLength(NOTES_MAX)
  })
})

describe('searching notes', () => {
  const notes = cleanNotes([
    { id: '1', text: 'Нужно проверить договор #работа', createdAt: 2 },
    { id: '2', text: 'Рецепт борща', createdAt: 1 },
  ])
  it('finds a text ignoring case, and returns all for an empty query', () => {
    expect(searchNotes(notes, 'ДОГОВОР').map((n) => n.id)).toEqual(['1'])
    expect(searchNotes(notes, '  ')).toHaveLength(2)
    expect(searchNotes(notes, 'нет такого')).toEqual([])
  })
})

describe('notes for the model', () => {
  const notes = cleanNotes([
    {
      id: 'a',
      text: 'Договор аренды: ставка 1450 евро в месяц #работа',
      createdAt: Date.UTC(2026, 11, 10),
      source: { sessionId: 's', sessionName: 'Аренда офиса' },
    },
    { id: 'b', text: 'Рецепт борща со свёклой #личное', createdAt: Date.UTC(2026, 11, 1) },
    { id: 'c', text: 'Протокол встречи по договору поставки #работа #q4', createdAt: Date.UTC(2026, 10, 20) },
  ])

  it('are found by keywords, word forms included, each with its date, tags, chat and a snippet', async () => {
    const { searchNotesForModel } = await import('./notes')
    const hits = searchNotesForModel(notes, 'ставку аренды')
    expect(hits[0]).toMatchObject({ id: 'a', date: '2026-12-10', tags: ['работа'], chat: 'Аренда офиса' })
    expect(hits[0].snippet).toContain('1450')
    expect(searchNotesForModel(notes, 'квантовая физика')).toEqual([])
  })

  it('can be narrowed to a tag, with or without keywords', async () => {
    const { searchNotesForModel } = await import('./notes')
    expect(
      searchNotesForModel(notes, 'договор', { tag: 'работа' })
        .map((h) => h.id)
        .sort()
    ).toEqual(['a', 'c'])
    expect(searchNotesForModel(notes, '', { tag: 'Работа' }).map((h) => h.id)).toEqual(['a', 'c'])
    expect(searchNotesForModel(notes, 'борщ', { tag: 'работа' })).toEqual([])
    expect(searchNotesForModel(notes, '').map((h) => h.id)).toEqual(['a', 'b', 'c'])
  })

  it('give at most the limit', async () => {
    const { searchNotesForModel } = await import('./notes')
    expect(searchNotesForModel(notes, '', { limit: 2 })).toHaveLength(2)
  })
})
