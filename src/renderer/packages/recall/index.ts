import type { ChatSearchHit } from '@shared/chat-history'
import { type NoteHit, searchNotesForModel } from '@shared/notes'
import type { Message } from '@shared/types'
import { getMessageText } from '@shared/utils/message'
import {
  formatRecall,
  RECALL_CHAT_HITS,
  RECALL_NOTE_HITS,
  RECALL_PER_CHAT,
  type Recall,
  recallQuery,
} from '@shared/recall'

/**
 * Recall (see shared/recall.ts): what the user's other chats and notes hold about what a message points back to.
 * The search outside is injected, so this is testable without storage.
 */

export interface RecallDeps {
  searchChats(query: string, limit: number, exceptChatId: string): Promise<ChatSearchHit[]>
  /** the user's notes, when the model may search them; undefined otherwise */
  getNotes?: () => Promise<Parameters<typeof searchNotesForModel>[0]>
}

/** The first search builds the index of all chats, which can take a while: past this the message goes without it */
export const RECALL_TIME_BUDGET_MS = 3000

export async function findRecall(
  text: string,
  options: { scope: 'off' | 'chat' | 'all'; currentChatId: string; budgetMs?: number },
  deps: RecallDeps
): Promise<Recall | undefined> {
  // only where the user let the model into their other chats
  if (options.scope !== 'all') return undefined
  const query = recallQuery(text)
  if (!query) return undefined
  const search = async (): Promise<Recall | undefined> => {
    const chats = await deps
      .searchChats(query, RECALL_CHAT_HITS * RECALL_PER_CHAT, options.currentChatId)
      .catch(() => [])
    let notes: NoteHit[] = []
    if (deps.getNotes) {
      try {
        notes = searchNotesForModel(await deps.getNotes(), query, { limit: RECALL_NOTE_HITS })
      } catch {
        notes = []
      }
    }
    return formatRecall(chats, notes)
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

/**
 * The message with what was found for it, when it points back and the memory of all chats is on. The find is kept on the
 * message, so regenerating the answer to it gives the same text, and so does a later edit of the chats.
 */
export async function withRecall<M extends Message>(
  message: M,
  options: { scope: 'off' | 'chat' | 'all'; currentChatId: string; notesForModel: boolean }
): Promise<M> {
  if (message.role !== 'user' || message.recall) return message
  const recall = await findRecall(
    getMessageText(message),
    { scope: options.scope, currentChatId: options.currentChatId },
    {
      searchChats: async (query, limit, exceptChatId) => {
        const { searchOtherChats } = await import('@/packages/chat-memory')
        return (await searchOtherChats(query, limit, exceptChatId)).results
      },
      ...(options.notesForModel ? { getNotes: async () => (await import('@/hooks/useNotes')).getNotes() } : {}),
    }
  )
  return recall ? { ...message, recall } : message
}
