import { describe, expect, it } from 'vitest'
import { createMessage } from './types'
import {
  formatRecall,
  pickHits,
  RECALL_TEXT_MAX,
  type RecallHit,
  recallAccess,
  recallMark,
  recallQuery,
  withoutStaleRecall,
} from './recall'

describe('recallQuery', () => {
  it('fires on a message that points back, and searches for the rest of it', () => {
    expect(recallQuery('А помнишь мы обсуждали хостинг для Anastasios site?')).toBe('хостинг для Anastasios site')
    expect(recallQuery('Do you remember we discussed the Paphos rental contract?')).toBe('Paphos rental contract')
    expect(recallQuery('в прошлый раз ты советовал тариф Hetzner CX22, какой он по цене')).toContain('Hetzner CX22')
    expect(recallQuery('What did we decide about the migration plan last time?')).toContain('migration plan')
  })

  it.each([
    ['Erinnerst du dich, was wir über Hetzner Server besprochen haben?', 'Hetzner Server'],
    ['Tu te souviens du contrat de location à Paphos ?', 'contrat'],
    ['¿Te acuerdas del contrato de alquiler?', 'contrato'],
    ['Ti ricordi il piano di migrazione?', 'piano'],
    ['Você se lembra do contrato de aluguel?', 'contrato'],
    ['Minns du att servern hette Hetzner?', 'Hetzner'],
    ['Husker du leiekontrakten?', 'leiekontrakten'],
  ])('fires in the other languages of the app: %s', (text, expected) => {
    expect(recallQuery(text)).toContain(expected)
  })

  it.each([
    'Wir haben heute schönes Wetter',
    'Nous avons un problème avec le serveur',
    'Temos um problema no servidor',
    'Abbiamo un problema con il server',
    'Kommer du hem snart?',
  ])('stays quiet on an ordinary sentence: %s', (text) => expect(recallQuery(text)).toBeNull())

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
  const chat: RecallHit = {
    kind: 'chat',
    chat: 'Hosting',
    chatId: 'c1',
    chapter: 2,
    n: 14,
    role: 'assistant',
    date: '2026-05-01',
    snippet: 'Hetzner CX22 costs 4.5 EUR',
  }
  const here: RecallHit = { kind: 'this', chapter: 1, n: 7, role: 'user', snippet: 'we chose Hetzner' }
  const note: RecallHit = { kind: 'note', id: 'n1', date: '2026-12-02', chat: 'Paphos', snippet: 'Rent is 900 EUR' }
  const all = recallAccess('all', true)

  it('is nothing when nothing was found, or nothing is allowed', () => {
    expect(formatRecall([], all)).toBeUndefined()
    expect(formatRecall([chat], recallAccess('chat', true))).toBeUndefined()
  })

  it('lists the finds with where they are, tells how far to trust them, and what to do next turn', () => {
    const text = formatRecall([here, chat, note], all) ?? ''
    expect(text).toContain("## From the user's earlier conversations and notes")
    expect(text).toContain('- This chat (chapter 1, #7, user): we chose Hetzner')
    expect(text).toContain('Chat "Hosting" (id: c1, chapter 2, #14, 2026-05-01, assistant): Hetzner CX22 costs 4.5 EUR')
    expect(text).toContain('Note (id: n1, 2026-12-02, from chat "Paphos"): Rent is 900 EUR')
    // the finds are matched by wording, and what an assistant said is not truth
    expect(text).toContain('not verified')
    expect(text).toContain('not established truth')
    // each find says how to read more
    expect(text).toContain('read_chat_history')
    expect(text).toContain('read_other_chat')
    expect(text).toContain('read_note')
    expect(text.endsWith('state in your answer the facts you use from it.')).toBe(true)
  })

  it('names only the tools that the finds need, and leaves out what the settings do not allow now', () => {
    const text = formatRecall([here, chat, note], recallAccess('chat', true)) ?? ''
    expect(text).toContain('This chat')
    expect(text).not.toContain('Hosting')
    expect(text).not.toContain('read_other_chat')
    expect(text).not.toContain('read_note')
    const withoutNotes = formatRecall([chat, note], recallAccess('all', false)) ?? ''
    expect(withoutNotes).not.toContain('Note (id')
    expect(withoutNotes).not.toContain('read_note')
  })

  it('cuts a long text from the end of the list, never the closing sentence', () => {
    const many: RecallHit[] = Array.from({ length: 40 }, (_, i) => ({ ...here, n: i + 1, snippet: 'x'.repeat(340) }))
    const text = formatRecall(many, all) ?? ''
    expect(text.length).toBeLessThanOrEqual(RECALL_TEXT_MAX)
    expect(text.endsWith('state in your answer the facts you use from it.')).toBe(true)
    expect(text).toContain('#1,')
  })
})

describe('pickHits', () => {
  it('takes at most two finds of one chat, so that the other chats get a place, and puts this chat first', () => {
    const c = { chat: 'Hosting', chatId: 'c1', n: 1, role: 'user', snippet: 's' }
    const many = Array.from({ length: 6 }, (_, i) => ({ ...c, n: i + 1 }))
    const other = { ...c, chatId: 'c2', chat: 'Other', n: 1 }
    const hits = pickHits({ this: [{ n: 9, role: 'user', snippet: 'here' }], chats: [...many, other] })
    expect(hits.map((h) => (h.kind === 'chat' ? h.chat : h.kind))).toEqual(['this', 'Hosting', 'Hosting', 'Other'])
  })
})

describe('recallAccess', () => {
  it('lets this chat in with any memory but off, other chats with all, notes with all and when the model may read them', () => {
    expect(recallAccess('off', true)).toEqual({ chats: false, thisChat: false, notes: false })
    expect(recallAccess('chat', true)).toEqual({ chats: false, thisChat: true, notes: false })
    expect(recallAccess('all', false)).toEqual({ chats: true, thisChat: true, notes: false })
    expect(recallAccess('all', true)).toEqual({ chats: true, thisChat: true, notes: true })
  })
})

describe('recallMark', () => {
  it('says where each find came from', () => {
    const marks = recallMark([
      { kind: 'this', chapter: 2, n: 7, role: 'user', snippet: '' },
      { kind: 'chat', chat: 'Hosting', chatId: 'c', n: 3, role: 'user', snippet: '' },
      { kind: 'note', id: 'n', date: '2026-12-02', snippet: '' },
    ])
    expect(marks).toEqual([
      { kind: 'this', title: '', ref: 'ch. 2 #7' },
      { kind: 'chat', title: 'Hosting', ref: '#3' },
      { kind: 'note', title: '', ref: '2026-12-02' },
    ])
  })
})

describe('withoutStaleRecall', () => {
  const recall = { hits: [{ kind: 'this' as const, n: 1, role: 'user', snippet: 's' }] }
  const user = (text: string, extra: object = {}) => ({ ...createMessage('user', text), id: 'm1', ...extra })

  it('drops the finds when the text of the message changed, and keeps them when it did not', () => {
    const before = user('помнишь про Hetzner?', { recall })
    expect(withoutStaleRecall(before, user('помнишь про Contabo?', { recall })).recall).toBeUndefined()
    expect(withoutStaleRecall(before, user('помнишь про Hetzner?', { recall })).recall).toEqual(recall)
  })

  it('leaves alone a message that has no finds, a message of the assistant and a new message', () => {
    const plain = user('hi')
    expect(withoutStaleRecall(plain, plain)).toBe(plain)
    const reply = { ...createMessage('assistant', 'a'), recall }
    expect(withoutStaleRecall(createMessage('assistant', 'b'), reply)).toBe(reply)
    const fresh = user('x', { recall })
    expect(withoutStaleRecall(undefined, fresh)).toBe(fresh)
  })
})
