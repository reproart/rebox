import type { ChatSearchHit } from '@shared/chat-history'
import type { Note } from '@shared/notes'
import { describe, expect, it, vi } from 'vitest'
import { findRecall } from './index'

const hit: ChatSearchHit = { chat: 'Hosting', chatId: 'c1', n: 3, role: 'assistant', snippet: 'Hetzner CX22' }
const note: Note = { id: 'n1', text: 'Hetzner contract number 77', createdAt: Date.UTC(2026, 11, 2) }
const base = { scope: 'all' as const, currentChatId: 'now' }

describe('findRecall', () => {
  it('searches the other chats by the words of a message that points back', async () => {
    const searchChats = vi.fn(async () => [hit])
    const recall = await findRecall('А помнишь мы обсуждали Hetzner?', base, { searchChats })
    expect(searchChats).toHaveBeenCalledWith('Hetzner', 10, 'now')
    expect(recall?.hits).toEqual([{ kind: 'chat', title: 'Hosting', ref: '#3' }])
  })

  it('adds notes only when the notes are offered', async () => {
    const searchChats = vi.fn(async () => [])
    expect(await findRecall('помнишь Hetzner?', base, { searchChats })).toBeUndefined()
    const recall = await findRecall('помнишь Hetzner?', base, { searchChats, getNotes: async () => [note] })
    expect(recall?.hits).toMatchObject([{ kind: 'note', ref: '2026-12-02' }])
  })

  it('does nothing outside the memory of all chats, or for a message that does not point back', async () => {
    const searchChats = vi.fn(async () => [hit])
    expect(await findRecall('помнишь Hetzner?', { ...base, scope: 'chat' }, { searchChats })).toBeUndefined()
    expect(await findRecall('помнишь Hetzner?', { ...base, scope: 'off' }, { searchChats })).toBeUndefined()
    expect(await findRecall('Расскажи про Hetzner', base, { searchChats })).toBeUndefined()
    expect(searchChats).not.toHaveBeenCalled()
  })

  it('goes on without it when the search fails or takes too long', async () => {
    const failing = vi.fn(async () => {
      throw new Error('storage')
    })
    expect(await findRecall('помнишь Hetzner?', base, { searchChats: failing })).toBeUndefined()
    const slow = vi.fn(() => new Promise<ChatSearchHit[]>(() => {}))
    expect(await findRecall('помнишь Hetzner?', { ...base, budgetMs: 20 }, { searchChats: slow })).toBeUndefined()
  })
})
