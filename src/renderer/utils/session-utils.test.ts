import { describe, expect, it } from 'vitest'

import type { Message, Session, SessionMeta } from '@shared/types'
import { sortSessionRecords } from '@/storage/SessionMetaStorage'

import {
  createSessionMetaRecordsFromLegacyList,
  mapMessagesOfAllChapters,
  sortSessions,
  threadBadgeName,
  threadNameAfterRename,
} from './session-utils'

describe('sortSessions', () => {
  it('returns empty array for empty input', () => {
    expect(sortSessions([])).toEqual([])
  })

  it('reverses regular sessions (newest first)', () => {
    const s1 = { id: 's1' } as unknown as SessionMeta
    const s2 = { id: 's2' } as unknown as SessionMeta
    const s3 = { id: 's3' } as unknown as SessionMeta

    expect(sortSessions([s1, s2, s3])).toEqual([s3, s2, s1])
  })

  it('puts starred sessions first', () => {
    const a = { id: 'a', starred: true } as unknown as SessionMeta
    const b = { id: 'b' } as unknown as SessionMeta
    const c = { id: 'c', starred: true } as unknown as SessionMeta

    expect(sortSessions([b, a, c])).toEqual([a, c, b])
  })

  it('filters out hidden sessions', () => {
    const visible = { id: 'visible' } as unknown as SessionMeta
    const hidden = { id: 'hidden', hidden: true } as unknown as SessionMeta

    expect(sortSessions([visible, hidden])).toEqual([visible])
  })

  it('handles mixed pinned + regular + hidden sessions', () => {
    const p1 = { id: 'p1', starred: true } as unknown as SessionMeta
    const r1 = { id: 'r1' } as unknown as SessionMeta
    const h1 = { id: 'h1', hidden: true } as unknown as SessionMeta
    const r2 = { id: 'r2' } as unknown as SessionMeta
    const p2 = { id: 'p2', starred: true } as unknown as SessionMeta

    expect(sortSessions([r1, p1, h1, r2, p2])).toEqual([p1, p2, r2, r1])
  })
})

describe('createSessionMetaRecordsFromLegacyList', () => {
  it('preserves legacy display order when records are sorted by sortOrder', () => {
    const justChat = { id: 'just-chat', name: 'Just chat', starred: true } as SessionMeta
    const markdown = { id: 'markdown', name: 'Markdown', starred: true } as SessionMeta
    const travel = { id: 'travel', name: 'Travel' } as SessionMeta
    const social = { id: 'social', name: 'Social' } as SessionMeta
    const software = { id: 'software', name: 'Software', starred: true } as SessionMeta
    const translator = { id: 'translator', name: 'Translator' } as SessionMeta

    const legacyList = [justChat, markdown, travel, social, software, translator]
    const records = createSessionMetaRecordsFromLegacyList(legacyList, 10_000)

    expect(sortSessionRecords(records).map((record) => record.id)).toEqual(
      sortSessions(legacyList).map((session) => session.id)
    )
    expect(sortSessionRecords(records).map((record) => record.id)).toEqual([
      'just-chat',
      'markdown',
      'software',
      'translator',
      'social',
      'travel',
    ])
  })
})

describe('threadBadgeName', () => {
  const thread = { id: 't', name: 'old', messages: [], createdAt: 0 }

  it('shows nothing in a chat with one thread: it repeated the title, or kept the name from before a rename', () => {
    expect(threadBadgeName({ name: 'Телеграм', threadName: 'Приветствие без конкретного запроса' })).toBeNull()
    expect(threadBadgeName({ name: 'Телеграм', threadName: 'Телеграм', threads: [] })).toBeNull()
  })

  it('shows the current thread name in a chat with several threads, when it differs from the title', () => {
    expect(threadBadgeName({ name: 'Chat', threadName: 'Second topic', threads: [thread] })).toBe('Second topic')
    expect(threadBadgeName({ name: 'Chat', threadName: 'Chat', threads: [thread] })).toBeNull()
    expect(threadBadgeName({ name: 'Chat', threadName: '  ', threads: [thread] })).toBeNull()
    expect(threadBadgeName({ name: 'Chat', threads: [thread] })).toBeNull()
  })
})

describe('threadNameAfterRename', () => {
  it('gives the thread the new name in a chat with one thread', () => {
    expect(threadNameAfterRename({}, 'Old', 'New')).toBe('New')
    expect(threadNameAfterRename({ threads: [] }, 'Old', 'New')).toBe('New')
  })

  it('leaves the thread name alone when there are other threads, or the name did not change', () => {
    expect(
      threadNameAfterRename({ threads: [{ id: 't', name: 'x', messages: [], createdAt: 0 }] }, 'Old', 'New')
    ).toBeUndefined()
    expect(threadNameAfterRename({}, 'Same', 'Same')).toBeUndefined()
  })
})

describe('mapMessagesOfAllChapters', () => {
  const msg = (id: string): Message => ({ id, role: 'user', contentParts: [{ type: 'text', text: id }] })
  const mark = (messages: Message[]) => messages.map((m) => ({ ...m, tokenCount: 1 }))

  it('applies the change to the current chapter and to every other one', () => {
    const session = {
      id: 's',
      name: 'chat',
      messages: [msg('now')],
      threads: [
        { id: 't1', name: 'one', createdAt: 1, messages: [msg('old-1')] },
        { id: 't2', name: 'two', createdAt: 2, messages: [msg('old-2')] },
      ],
    } as unknown as Session
    const mapped = mapMessagesOfAllChapters(session, mark)
    expect(mapped.messages.map((m) => m.tokenCount)).toEqual([1])
    expect(mapped.threads?.flatMap((t) => t.messages.map((m) => m.tokenCount))).toEqual([1, 1])
    expect(mapped.threads?.map((t) => t.name)).toEqual(['one', 'two'])
    // the original is not changed
    expect(session.messages[0].tokenCount).toBeUndefined()
  })

  it('adds no threads to a chat that has none', () => {
    const session = { id: 's', name: 'chat', messages: [msg('a')] } as unknown as Session
    expect(mapMessagesOfAllChapters(session, mark)).not.toHaveProperty('threads')
  })
})
