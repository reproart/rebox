import type { Message, Session, SessionMeta, SessionMetaRecord } from '@shared/types'
import { mapValues } from 'lodash'
import { migrateMessage } from '../../shared/utils/message'

export function migrateSession(session: Session): Session {
  return {
    ...session,
    settings: {
      // temperature未设置的时候使用默认值undefined，这样才能覆盖全局设置
      temperature: undefined,
      ...session.settings,
    },
    messages: session.messages?.map((m) => migrateMessage(m)) || [],
    threads: session.threads?.map((t) => ({
      ...t,
      messages: t.messages.map((m) => migrateMessage(m)) || [],
    })),
    messageForksHash: mapValues(session.messageForksHash || {}, (forks) => ({
      ...forks,
      lists:
        forks.lists?.map((list) => ({
          ...list,
          messages: list.messages?.map((m) => migrateMessage(m)) || [],
        })) || [],
    })),
  }
}

/**
 * The name of the current thread, for the grey label next to the chat's title: only when it says something the
 * title does not, that is when the chat has other threads (New Thread) and this one has a name of its own. In a
 * chat with one thread the label repeated the title, and after a rename it showed the old, stale name.
 */
export function threadBadgeName(session: Pick<Session, 'name' | 'threadName' | 'threads'>): string | null {
  if (!session.threads?.length) return null
  const name = session.threadName?.trim()
  return name && name !== session.name ? name : null
}

/**
 * A chat with one thread was named together with it (the name the model gave is both). When the chat is renamed,
 * the thread takes the new name too, so that it does not keep the old one for later (the thread list). Returns
 * the new thread name, or undefined when the thread has a name of its own (the chat has other threads) or the
 * name did not change.
 */
export function threadNameAfterRename(
  session: Pick<Session, 'threads'>,
  oldName: string,
  newName: string
): string | undefined {
  if (session.threads?.length || oldName === newName) return undefined
  return newName
}

export function sortSessions(sessions: SessionMeta[]): SessionMeta[] {
  const reversed: SessionMeta[] = []
  const pinned: SessionMeta[] = []
  for (const sess of sessions) {
    // Skip hidden sessions (e.g., migrated picture sessions)
    if (sess.hidden) {
      continue
    }
    if (sess.starred) {
      pinned.push(sess)
      continue
    }
    reversed.unshift(sess)
  }
  return pinned.concat(reversed)
}

export function createSessionMetaRecordsFromLegacyList(sessions: SessionMeta[], now = Date.now()): SessionMetaRecord[] {
  const sortedVisibleSessions = sortSessions(sessions)
  const sortOrderById = new Map(sortedVisibleSessions.map((session, i) => [session.id, now - i * 1000]))
  const hiddenSortOrderStart = now - sortedVisibleSessions.length * 1000

  return sessions.map((session, i) => ({
    ...session,
    sortOrder: sortOrderById.get(session.id) ?? hiddenSortOrderStart - i * 1000,
    createdAt: now - i * 1000,
  }))
}

/**
 * The session with `map` applied to the messages of every chapter, not only the current one. For what is stored
 * about a message wherever it is (token counts): the exchanges a new chapter takes along from the one before it
 * are counted in the context, and their counts have to be kept in that chapter.
 */
export function mapMessagesOfAllChapters(session: Session, map: (messages: Message[]) => Message[]): Session {
  return {
    ...session,
    messages: map(session.messages),
    ...(session.threads?.length
      ? { threads: session.threads.map((thread) => ({ ...thread, messages: map(thread.messages) })) }
      : {}),
  }
}
