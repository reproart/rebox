import type { ChatSearchHit, HistorySearchHit } from '@shared/chat-history'
import type { Note } from '@shared/notes'
import { recallAccess } from '@shared/recall'
import { describe, expect, it, vi } from 'vitest'
import { findRecall } from './index'

const hit: ChatSearchHit = { chat: 'Hosting', chatId: 'c1', n: 3, role: 'assistant', snippet: 'Hetzner CX22' }
const here: HistorySearchHit = { n: 7, role: 'user', snippet: 'we chose Hetzner at first' }
const note: Note = { id: 'n1', text: 'Hetzner contract number 77', createdAt: Date.UTC(2026, 11, 2) }
const all = recallAccess('all', true)
const base = { access: all, currentChatId: 'now' }

describe('findRecall', () => {
  it('searches the other chats by the words of a message that points back', async () => {
    const searchChats = vi.fn(async () => [hit])
    const recall = await findRecall('А помнишь мы обсуждали Hetzner?', base, { searchChats })
    expect(searchChats).toHaveBeenCalledWith('Hetzner', 10, 'now')
    expect(recall?.hits).toMatchObject([{ kind: 'chat', chat: 'Hosting', n: 3 }])
  })

  it('searches the part of this chat that the model does not see, and puts it first', async () => {
    const searchThisChat = vi.fn(() => [here])
    const recall = await findRecall('помнишь Hetzner?', base, { searchThisChat, searchChats: async () => [hit] })
    expect(searchThisChat).toHaveBeenCalledWith('Hetzner', 3)
    expect(recall?.hits.map((h) => h.kind)).toEqual(['this', 'chat'])
  })

  it('looks only in this chat with the memory of this chat, and nowhere with the memory off', async () => {
    const searchChats = vi.fn(async () => [hit])
    const searchThisChat = vi.fn(() => [here])
    const getNotes = vi.fn(async () => [note])
    const chatOnly = await findRecall(
      'помнишь Hetzner?',
      { ...base, access: recallAccess('chat', true) },
      { searchThisChat, searchChats, getNotes }
    )
    expect(chatOnly?.hits.map((h) => h.kind)).toEqual(['this'])
    expect(searchChats).not.toHaveBeenCalled()
    expect(getNotes).not.toHaveBeenCalled()
    const off = await findRecall(
      'помнишь Hetzner?',
      { ...base, access: recallAccess('off', true) },
      { searchThisChat, searchChats, getNotes }
    )
    expect(off).toBeUndefined()
  })

  it('adds notes only when they are offered', async () => {
    const searchChats = vi.fn(async () => [])
    const without = await findRecall(
      'помнишь Hetzner?',
      { ...base, access: recallAccess('all', false) },
      { searchChats, getNotes: async () => [note] }
    )
    expect(without).toBeUndefined()
    const recall = await findRecall('помнишь Hetzner?', base, { searchChats, getNotes: async () => [note] })
    expect(recall?.hits).toMatchObject([{ kind: 'note', date: '2026-12-02' }])
  })

  it('does nothing for a message that does not point back', async () => {
    const searchChats = vi.fn(async () => [hit])
    expect(await findRecall('Расскажи про Hetzner', base, { searchChats })).toBeUndefined()
    expect(searchChats).not.toHaveBeenCalled()
  })

  it('goes on without it when a search fails or takes too long', async () => {
    const failing = vi.fn(async () => {
      throw new Error('storage')
    })
    expect(await findRecall('помнишь Hetzner?', base, { searchChats: failing })).toBeUndefined()
    const slow = vi.fn(() => new Promise<ChatSearchHit[]>(() => {}))
    expect(await findRecall('помнишь Hetzner?', { ...base, budgetMs: 20 }, { searchChats: slow })).toBeUndefined()
  })
})
