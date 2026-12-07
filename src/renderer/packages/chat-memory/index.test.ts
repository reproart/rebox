import type { Message, Session } from '@shared/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sessions = new Map<string, Partial<Session>>()
const metas: { id: string; sortOrder: number; type?: string; hidden?: boolean }[] = []
const getSession = vi.fn(async (id: string) => sessions.get(id) ?? null)

vi.mock('@/stores/chatStore', () => ({
  listAllSessionsMeta: async () => metas,
  getSession: (id: string) => getSession(id),
}))

import { notifyChatChanged } from '@/stores/chatChangeEvents'
import { clearChatIndex, readOtherChat, searchOtherChats } from './index'

const msg = (id: string, role: Message['role'], text: string): Message => ({
  id,
  role,
  contentParts: [{ type: 'text', text }],
})

function addChat(id: string, name: string, texts: string[], extra: { type?: string; hidden?: boolean } = {}) {
  sessions.set(id, {
    id,
    name,
    type: extra.type as never,
    messages: texts.map((t, i) => msg(`${id}${i}`, i % 2 ? 'assistant' : 'user', t)),
  })
  metas.push({ id, sortOrder: metas.length, ...extra })
}

describe('chat memory index', () => {
  beforeEach(() => {
    sessions.clear()
    metas.length = 0
    getSession.mockClear()
    clearChatIndex()
    addChat('rent', 'Rent', ['Рассчитай аренду, ставка 1450 евро', 'Итого 52 200 евро'])
    addChat('py', 'Python', ['parse invoices with pandas', 'use read_csv'])
    addChat('pic', 'Picture', ['a cat in a hat'], { type: 'picture' })
    addChat('hid', 'Hidden', ['a secret about invoices'], { hidden: true })
  })

  it('searches other chats, and not the current one, pictures or hidden chats', async () => {
    const { results, chats } = await searchOtherChats('invoices', 8, 'rent')
    expect(results.map((r) => r.chatId)).toEqual(['py'])
    expect(chats).toBe(1)
    expect((await searchOtherChats('cat hat', 8)).results).toEqual([])
  })

  it('finds Russian word forms', async () => {
    const { results } = await searchOtherChats('ставку аренды', 8, 'py')
    expect(results[0]).toMatchObject({ chatId: 'rent', n: 1, chat: 'Rent' })
  })

  it('loads each chat once and again only after it changed', async () => {
    await searchOtherChats('invoices', 8)
    await searchOtherChats('pandas', 8)
    expect(getSession).toHaveBeenCalledTimes(2)
    sessions.set('py', { id: 'py', name: 'Python', messages: [msg('p0', 'user', 'now about kubernetes')] })
    notifyChatChanged('py')
    const { results } = await searchOtherChats('kubernetes', 8)
    expect(results[0].chatId).toBe('py')
    expect(getSession).toHaveBeenCalledTimes(3)
  })

  it('forgets a chat that was deleted', async () => {
    await searchOtherChats('invoices', 8)
    metas.splice(
      metas.findIndex((m) => m.id === 'py'),
      1
    )
    sessions.delete('py')
    notifyChatChanged('py')
    expect((await searchOtherChats('invoices', 8)).results).toEqual([])
  })

  it('shares one loading pass between searches that arrive together', async () => {
    await Promise.all([searchOtherChats('invoices', 8), searchOtherChats('pandas', 8), searchOtherChats('аренда', 8)])
    expect(getSession).toHaveBeenCalledTimes(2)
  })

  it('reads a whole other chat, but not a picture chat or an unknown one', async () => {
    const chat = await readOtherChat('rent')
    expect(chat?.name).toBe('Rent')
    expect(chat?.history.last).toBe(2)
    expect(await readOtherChat('pic')).toBeNull()
    expect(await readOtherChat('nope')).toBeNull()
  })
})
