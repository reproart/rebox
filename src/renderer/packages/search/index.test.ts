// @vitest-environment node
import type { FolderNoteFound } from '@shared/notes-folder'
import type { Message, Session, SessionMetaRecord } from '@shared/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const stored = new Map<string, Session>()
const reads = vi.fn()
vi.mock('@/storage', () => ({
  default: {
    getItem: async (key: string) => {
      reads(key)
      return stored.get(key) ?? null
    },
  },
}))
vi.mock('@/storage/StoreStorage', () => ({ StorageKeyGenerator: { session: (id: string) => id } }))
vi.mock('@/utils/session-utils', () => ({ migrateSession: (s: Session) => s }))

const { notifyChatChanged } = await import('@/stores/chatChangeEvents')
const { chatItems, findByWords, foundFile, foundNear, loadChats, mergeFound, noteItems } = await import('./index')

const message = (id: string, text: string, more: Partial<Message> = {}): Message => ({
  id,
  role: 'user',
  contentParts: [{ type: 'text', text }],
  timestamp: 1000,
  ...more,
})
const chat = (id: string, name: string, messages: Message[], more: Partial<Session> = {}) => {
  stored.set(id, { id, name, messages, ...more } as Session)
  notifyChatChanged(id)
  return { id, name, sortOrder: 500, createdAt: 1 } as SessionMetaRecord
}
const at = (m: SessionMetaRecord) => m.sortOrder
const load = (metas: SessionMetaRecord[]) => loadChats(metas, { stale: () => false, onPart: () => undefined })
const keys = (list: { key: string }[]) => list.map((x) => x.key)

beforeEach(() => {
  stored.clear()
  reads.mockClear()
})

describe('the texts of the chats', () => {
  it('are the messages of every chapter, without the system prompt and summaries', async () => {
    const meta = chat(
      'a',
      'Bath #home',
      [message('s', 'be brief', { role: 'system' }), message('1', 'tiles'), message('2', 'sum', { isSummary: true })],
      { threads: [{ id: 't', name: 'old', createdAt: 1, messages: [message('0', 'grout')] }] }
    )
    await load([meta])
    expect(chatItems([meta], [], at).map((x) => [x.key, x.title, x.text])).toEqual([
      ['chat:a', 'Bath', 'Bath'],
      ['message:a:0', 'Bath', 'grout'],
      ['message:a:1', 'Bath', 'tiles'],
    ])
    expect(keys(chatItems([meta], [], at, true))).toEqual(['message:a:0', 'message:a:1'])
  })

  it('are read once, and again when the chat changed', async () => {
    const meta = chat('a', 'A', [message('1', 'one')])
    await load([meta])
    await load([meta])
    expect(reads).toHaveBeenCalledTimes(1)
    chat('a', 'A', [message('1', 'two')])
    await load([meta])
    expect(chatItems([meta], [], at, true)[0].text).toBe('two')
  })

  it('are narrowed by tags: a tag of the chat, and #telegram of a message', async () => {
    const a = chat('a', 'Bath #home', [message('1', 'x'), message('2', 'y', { sentToTelegram: true })])
    const b = chat('b', 'Car', [message('1', 'z')])
    await load([a, b])
    expect(keys(chatItems([a, b], ['ho'], at))).toEqual(['chat:a', 'message:a:1', 'message:a:2'])
    expect(keys(chatItems([a, b], ['telegram'], at))).toEqual(['message:a:2'])
  })
})

describe('the list of results', () => {
  it('has three messages of a chat at most, and says how many more there are', async () => {
    const metas = [
      chat(
        'a',
        'Long talk',
        [1, 2, 3, 4, 5].map((n) => message(`${n}`, `tiles ${n}`, { timestamp: n }))
      ),
      chat('b', 'Other', [message('1', 'tiles too', { timestamp: 0.5 })]),
    ]
    await load(metas)
    const { found, matched } = findByWords(chatItems(metas, [], at), 'tiles')
    expect(found.map((x) => [x.key, x.more])).toEqual([
      ['message:a:5', undefined],
      ['message:a:4', undefined],
      ['message:a:3', 2],
      ['message:b:1', undefined],
    ])
    expect(matched.size).toBe(6)
  })

  it('puts a chat found by its name first, without a line', async () => {
    const meta = chat('a', 'Tiles #home', [message('1', 'tiles', { timestamp: Date.now() })])
    await load([meta])
    const { found } = findByWords(chatItems([meta], [], at), 'tile')
    expect(keys(found)).toEqual(['chat:a', 'message:a:1'])
    expect(found[0].line).toEqual([])
    expect(found[0].titleParts).toEqual([{ text: 'Tiles', hit: true }])
  })

  it('knows a prompt from a note', () => {
    const notes = [
      { id: '1', text: 'Buy glue #home', createdAt: 1 },
      { id: '2', text: 'Sum up. #prompt', createdAt: 2 },
    ]
    expect(noteItems(notes, []).map((x) => x.kind)).toEqual(['note', 'prompt'])
    expect(keys(noteItems(notes, ['home']))).toEqual(['note:1'])
  })

  it('takes in what is found later without moving what is there', async () => {
    const meta = chat('a', 'A', [message('1', 'white tiles for the bath'), message('2', 'tiles in the hall')])
    await load([meta])
    const items = chatItems([meta], [], at, true)
    const { found } = findByWords(items, 'white tiles')
    const near = foundNear({ ...items[0], key: 'message:b:9' }, 'ceramic on the floor', 0.8)
    const far = foundNear({ ...items[0], key: 'message:b:8' }, 'floor', 0.36)
    const merged = mergeFound(found, [far, near, { ...near, key: found[0].key }])
    expect(merged[0].key).toBe('message:a:1')
    expect(keys(merged).indexOf('message:b:9')).toBeLessThan(keys(merged).indexOf('message:b:8'))
    expect(merged.length).toBe(found.length + 2)
  })

  it('says of a file whether the words are in it', () => {
    const hit = (snippet: string, matchedBy: 'words' | 'meaning'): FolderNoteFound => ({
      note: { id: 'p.md', name: 'Plan', folder: '', mtimeMs: 5, size: 1, preview: '', more: false, tags: [] },
      section: '',
      snippet,
      relevance: 0.6,
      matchedBy,
    })
    expect(foundFile(hit('white tiles', 'meaning'), 'tile').near).toBeUndefined()
    expect(foundFile(hit('ceramic', 'meaning'), 'tile').near).toBe(true)
    expect(foundFile(hit('ceramic', 'words'), 'tile').near).toBeUndefined()
  })
})
