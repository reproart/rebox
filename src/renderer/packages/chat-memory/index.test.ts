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

  it('only what came from or went to Telegram, when asked', async () => {
    sessions.set('bot', {
      id: 'bot',
      name: 'Telegram chat',
      messages: [
        { ...msg('b0', 'user', 'what is a modbus register'), telegram: { restricted: true } },
        msg('b1', 'assistant', 'a modbus register holds 16 bits'),
      ],
    })
    metas.push({ id: 'bot', sortOrder: metas.length })
    addChat('desk', 'Desk', ['modbus on the computer', 'modbus answer on the computer'])
    const all = await searchOtherChats('modbus', 8)
    expect(new Set(all.results.map((r) => r.chatId))).toEqual(new Set(['bot', 'desk']))
    const only = await searchOtherChats('modbus', 8, undefined, { onlyTelegram: true })
    expect(only.results.map((r) => r.chatId)).toEqual(['bot', 'bot'])
    // no words: the latest of them
    const latest = await searchOtherChats('', 8, undefined, { onlyTelegram: true })
    expect(latest.results).toHaveLength(2)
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

describe('chat memory and chapters', () => {
  beforeEach(() => {
    sessions.clear()
    metas.length = 0
    clearChatIndex()
  })

  it('searches the archived chapters of another chat too, and reads a chapter by its number', async () => {
    const t = (id: string, role: Message['role'], text: string, timestamp: number): Message => ({
      ...msg(id, role, text),
      timestamp,
    })
    sessions.set('trip', {
      id: 'trip',
      name: 'Trip',
      threadName: 'Hotels',
      messages: [
        t('h1', 'user', 'book a hotel in Lisbon', 9000),
        t('h2', 'assistant', 'Hotel Avenida, 120 euro', 9100),
      ],
      threads: [
        {
          id: 'x',
          name: 'Flights',
          createdAt: 0,
          messages: [
            t('f1', 'user', 'flight to Lisbon on 12 May, gate B7', 1000),
            t('f2', 'assistant', 'TAP 1234', 1100),
          ],
        },
      ],
    })
    metas.push({ id: 'trip', sortOrder: 0 })

    const { results } = await searchOtherChats('gate B7', 8)
    expect(results[0]).toMatchObject({ chatId: 'trip', chapter: 1, chapterName: 'Flights', n: 1 })

    const flights = await readOtherChat('trip', 1)
    expect(flights?.history.messages.map((m) => m.message.id)).toEqual(['f1', 'f2'])
    // no chapter given: the one the chat is on now
    expect((await readOtherChat('trip'))?.history.messages.map((m) => m.message.id)).toEqual(['h1', 'h2'])
    expect(await readOtherChat('trip', 7)).toMatchObject({ noChapter: 2 })
  })
})
