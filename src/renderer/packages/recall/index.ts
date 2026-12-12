import type { ChatSearchHit, HistorySearchHit } from '@shared/chat-history'
import { type NoteHit, searchNotesForModel } from '@shared/notes'
import {
  pickHits,
  RECALL_CHAT_HITS,
  RECALL_NOTE_HITS,
  RECALL_PER_CHAT,
  RECALL_THIS_HITS,
  type Recall,
  type RecallAccess,
  recallQuery,
} from '@shared/recall'

/**
 * Recall (see shared/recall.ts): what the user's chats and notes hold about what a message points back to. The
 * searches outside are injected, so this is testable without storage.
 */

export interface RecallDeps {
  /** the part of this chat outside the context (synchronous: it is in memory) */
  searchThisChat?: (query: string, limit: number) => HistorySearchHit[]
  searchChats?: (query: string, limit: number, exceptChatId: string) => Promise<ChatSearchHit[]>
  /** the user's notes */
  getNotes?: () => Promise<Parameters<typeof searchNotesForModel>[0]>
}

/** The first search of other chats builds the index of all of them, which can take a while: past this the message goes without it */
export const RECALL_TIME_BUDGET_MS = 3000

export async function findRecall(
  text: string,
  options: { access: RecallAccess; currentChatId: string; budgetMs?: number },
  deps: RecallDeps
): Promise<Recall | undefined> {
  const { access } = options
  if (!access.chats && !access.thisChat && !access.notes) return undefined
  const query = recallQuery(text)
  if (!query) return undefined

  const search = async (): Promise<Recall | undefined> => {
    let here: HistorySearchHit[] = []
    if (access.thisChat && deps.searchThisChat) {
      try {
        here = deps.searchThisChat(query, RECALL_THIS_HITS)
      } catch {
        here = []
      }
    }
    const chats =
      access.chats && deps.searchChats
        ? await deps.searchChats(query, RECALL_CHAT_HITS * RECALL_PER_CHAT, options.currentChatId).catch(() => [])
        : []
    let notes: NoteHit[] = []
    if (access.notes && deps.getNotes) {
      try {
        notes = searchNotesForModel(await deps.getNotes(), query, { limit: RECALL_NOTE_HITS })
      } catch {
        notes = []
      }
    }
    const hits = pickHits({ this: here, chats, notes })
    return hits.length > 0 ? { hits } : undefined
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), options.budgetMs ?? RECALL_TIME_BUDGET_MS)
  })
  try {
    return await Promise.race([search(), late])
  } finally {
    clearTimeout(timer)
  }
}

/** The searches of the app: the other chats and the notes are read from the storage when first needed */
export function appRecallDeps(searchThisChat?: RecallDeps['searchThisChat']): RecallDeps {
  return {
    searchThisChat,
    searchChats: async (query, limit, exceptChatId) => {
      const { searchOtherChats } = await import('@/packages/chat-memory')
      return (await searchOtherChats(query, limit, exceptChatId)).results
    },
    getNotes: async () => (await import('@/hooks/useNotes')).getNotes(),
  }
}
