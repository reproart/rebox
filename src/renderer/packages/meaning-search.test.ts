// @vitest-environment node
import type { Session } from '@shared/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const chats = new Map<string, Session>()
vi.mock('@/platform', () => ({ default: { type: 'desktop' } }))
vi.mock('@/storage', () => ({
  default: { getItem: async (key: string) => chats.get(key.replace('session:', '')) ?? null },
}))
vi.mock('@/storage/StoreStorage', () => ({ StorageKeyGenerator: { session: (id: string) => `session:${id}` } }))
vi.mock('@/stores/chatStore', () => ({
  getMetaStorage: async () => ({
    getPage: async () => ({ items: [...chats.keys()].map((id) => ({ id })), nextCursor: null }),
  }),
}))
vi.mock('@/stores/sessionHelpers', () => ({ searchableMessages: (s: Session) => s.messages }))

const { passagesOf, searchByMeaning } = await import('./meaning-search')

const chat = (id: string, ...texts: string[]): Session => ({
  id,
  name: id,
  messages: texts.map((text, i) => ({
    id: `${id}-${i}`,
    role: i % 2 ? 'assistant' : 'user',
    contentParts: [{ type: 'text', text }],
  })),
})

// "close" is what mentions soup or borscht
let model = true
const invoke = vi.fn(async (_channel: string, _query: string, texts: string[]) =>
  model ? texts.map((t) => (/borscht/.test(t) ? 0.8 : /soup/.test(t) ? 0.5 : 0.1)) : null
)
vi.stubGlobal('window', { electronAPI: { invoke } })

beforeEach(() => {
  model = true
  chats.clear()
  chats.set('a', chat('a', 'what about some borscht tonight', 'the car needs an oil change'))
  chats.set('b', chat('b', 'a soup recipe for the weekend', 'ok'))
})

const run = async (query: string, exclude = new Set<string>(), sessionId?: string) => {
  let hits: { session: Session; similarity: number; passage: string }[] = []
  const status = await searchByMeaning(query, {
    exclude,
    sessionId,
    stale: () => false,
    onResult: (h) => {
      hits = h
    },
  })
  return { status, found: hits.map((h) => `${h.session.id} ${h.similarity}`), hits }
}

describe('searching the chats by meaning', () => {
  it('gives the close messages of all chats, the closest first', async () => {
    expect((await run('something to eat')).found).toEqual(['a 0.8', 'b 0.5'])
  })

  it('leaves out what the search by words already shows, and keeps to one chat when asked', async () => {
    expect((await run('something to eat', new Set(['a:a-0']))).found).toEqual(['b 0.5'])
    expect((await run('something to eat', new Set(), 'b')).found).toEqual(['b 0.5'])
  })

  it('says when there is no model', async () => {
    model = false
    expect((await run('something to eat')).status).toBe('no-model')
  })

  it('cuts a long message into parts and drops the tiny ones', () => {
    const parts = passagesOf(`${'word '.repeat(400)}\n\nok`)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every((p) => p.length <= 800)).toBe(true)
    expect(passagesOf('ok')).toEqual([])
  })
})
