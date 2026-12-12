import { describe, expect, it } from 'vitest'
import { formatRecall, RECALL_SNIPPET_MAX, recallQuery } from './recall'

describe('recallQuery', () => {
  it('fires on a message that points back, and searches for the rest of it', () => {
    expect(recallQuery('А помнишь мы обсуждали хостинг для Anastasios site?')).toBe('хостинг для Anastasios site')
    expect(recallQuery('Do you remember we discussed the Paphos rental contract?')).toBe('Paphos rental contract')
    expect(recallQuery('в прошлый раз ты советовал тариф Hetzner CX22, какой он по цене')).toContain('Hetzner CX22')
    expect(recallQuery('What did we decide about the migration plan last time?')).toContain('migration plan')
  })

  it('stays quiet on a message that does not point back, and on a pointer with nothing to look for', () => {
    expect(recallQuery('Объясни, как работает кэш промпта')).toBeNull()
    expect(recallQuery('Remember that I prefer short answers')).toBeNull()
    expect(recallQuery('А помнишь?')).toBeNull()
    expect(recallQuery('')).toBeNull()
    // a word that only contains a trigger is not one
    expect(recallQuery('Непомнишь ничего')).toBeNull()
  })

  it('cuts the query to a sane length', () => {
    expect(recallQuery(`помнишь ${'слово '.repeat(200)}`)?.length).toBeLessThanOrEqual(300)
  })
})

describe('formatRecall', () => {
  const chat = {
    chat: 'Hosting',
    chatId: 'c1',
    chapter: 2,
    n: 14,
    role: 'assistant',
    date: '2026-05-01',
    snippet: 'Hetzner CX22 costs 4.5 EUR',
  }
  const note = { id: 'n1', date: '2026-12-02', tags: [], chat: 'Paphos', snippet: 'Rent is 900 EUR' }

  it('is nothing when nothing was found', () => {
    expect(formatRecall([], [])).toBeUndefined()
  })

  it('lists the finds with where they are, for the model, and gives the message a short mark', () => {
    const recall = formatRecall([chat], [note])
    expect(recall?.text).toContain("## From the user's earlier conversations and notes")
    expect(recall?.text).toContain(
      'Chat "Hosting" (id: c1, chapter 2, #14, 2026-05-01, assistant): Hetzner CX22 costs 4.5 EUR'
    )
    expect(recall?.text).toContain('Note (id: n1, 2026-12-02, from chat "Paphos"): Rent is 900 EUR')
    expect(recall?.text).toContain('read_note')
    // the model is told that this lives one turn
    expect(recall?.text).toContain('state in your answer the facts you use')
    expect(recall?.hits).toEqual([
      { kind: 'chat', title: 'Hosting', ref: '#14' },
      { kind: 'note', title: 'Paphos', ref: '2026-12-02' },
    ])
  })

  it('does not mention read_note when there are no notes, and clips a long snippet', () => {
    const recall = formatRecall([{ ...chat, snippet: 'x'.repeat(2000) }], [])
    expect(recall?.text).not.toContain('read_note')
    expect(recall?.text.length).toBeLessThan(RECALL_SNIPPET_MAX + 700)
  })

  it('takes at most two finds of one chat, so that the other chats get a place', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ ...chat, n: i + 1, snippet: `s${i}` }))
    const other = { ...chat, chatId: 'c2', chat: 'Other', n: 1, snippet: 'other' }
    const recall = formatRecall([...many, other], [])
    expect(recall?.hits.map((h) => h.title)).toEqual(['Hosting', 'Hosting', 'Other'])
  })
})
