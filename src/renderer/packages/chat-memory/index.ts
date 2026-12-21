import {
  type ChatDocument,
  type ChatSearchHit,
  chapterCountOf,
  chapterOf,
  chatDocuments,
  searchChats,
  wholeHistory,
} from '@shared/chat-history'
import type { Message } from '@shared/types'
import { onChatChanged } from '@/stores/chatChangeEvents'
import * as chatStore from '@/stores/chatStore'

// Rebox: search over the user's other chats, for the model's "do you remember we discussed…".
// The index is built when the model first searches (not at start), kept in memory only, and a chat
// is indexed again when it changes. It holds the newest chats up to a size cap.

/** Characters of message text kept in the index; the newest chats are kept first */
export const CHAT_INDEX_MAX_CHARS = 30_000_000
const LOAD_PARALLEL = 6

interface Entry {
  name: string
  updatedAt: number
  docs: ChatDocument[]
  chars: number
}

const entries = new Map<string, Entry>()
let loading: Promise<void> | null = null
onChatChanged((id) => entries.delete(id))

const sizeOf = (docs: ChatDocument[]) => docs.reduce((n, d) => n + d.text.length * 2, 0)

function lastTime(messages: Message[]) {
  let t = 0
  for (const m of messages) t = Math.max(t, m.updatedAt ?? m.timestamp ?? 0)
  return t
}

async function loadMissing() {
  const metas = (await chatStore.listAllSessionsMeta()).filter((m) => m.type !== 'picture' && !m.hidden)
  const known = new Set(metas.map((m) => m.id))
  for (const id of entries.keys()) if (!known.has(id)) entries.delete(id)
  // newest chats first, so that the size cap drops the oldest
  const todo = metas.filter((m) => !entries.has(m.id)).sort((a, b) => b.sortOrder - a.sortOrder)
  for (let i = 0; i < todo.length; i += LOAD_PARALLEL) {
    await Promise.all(
      todo.slice(i, i + LOAD_PARALLEL).map(async (meta) => {
        try {
          const session = await chatStore.getSession(meta.id)
          if (!session) return
          // every chapter of the chat is searched, not only the current one
          const docs = chatDocuments(meta.id, session.name || 'Untitled', {
            messages: session.messages ?? [],
            threads: session.threads,
            threadName: session.threadName,
          })
          entries.set(meta.id, {
            name: session.name || 'Untitled',
            updatedAt: lastTime([...(session.threads ?? []).flatMap((t) => t.messages), ...(session.messages ?? [])]),
            docs,
            chars: sizeOf(docs),
          })
        } catch (err) {
          console.error('chat index: could not read chat', meta.id, err)
        }
      })
    )
  }
  // keep the newest chats within the cap
  let total = 0
  const byAge = [...entries.entries()].sort((a, b) => b[1].updatedAt - a[1].updatedAt)
  for (const [id, entry] of byAge) {
    total += entry.chars
    if (total > CHAT_INDEX_MAX_CHARS) entries.delete(id)
  }
}

async function ensureIndex() {
  // searches that arrive together share one loading pass
  if (!loading) {
    loading = loadMissing().finally(() => {
      loading = null
    })
  }
  await loading
}

export interface ChatMemorySearchResult {
  results: ChatSearchHit[]
  note?: string
}

/** Searches the user's chats other than `exceptChatId` */
export async function searchOtherChats(
  query: string,
  limit: number,
  exceptChatId?: string,
  options: { onlyTelegram?: boolean } = {}
) {
  await ensureIndex()
  const docs: ChatDocument[] = []
  for (const [id, entry] of entries) if (id !== exceptChatId) docs.push(...entry.docs)
  const results = searchChats(docs, query, limit, options)
  const chats = [...entries.keys()].filter((id) => id !== exceptChatId).length
  return { results, chats }
}

/**
 * Messages of another chat, whole, to read by number. `chapter` is the number a search hit gave; without it
 * the chapter the chat is on now.
 */
export async function readOtherChat(chatId: string, chapter?: number) {
  const session = await chatStore.getSession(chatId)
  if (!session || session.type === 'picture') return null
  const chat = { messages: session.messages ?? [], threads: session.threads, threadName: session.threadName }
  const name = session.name || 'Untitled'
  if (chapter === undefined) return { name, history: wholeHistory(chat.messages) }
  const found = chapterOf(chat, chapter)
  if (!found) return { name, history: wholeHistory([]), noChapter: chapterCountOf(chat) }
  return { name, history: wholeHistory(found.messages) }
}

/** Forgets the index (tests, and when the user turns the feature off) */
export function clearChatIndex() {
  entries.clear()
}
