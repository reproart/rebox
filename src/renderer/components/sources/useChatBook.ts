import type { Session } from '@shared/types'
import { useCallback } from 'react'
import * as chatStore from '@/stores/chatStore'
import { useUIStore } from '@/stores/uiStore'

export type ChatBook = NonNullable<Session['book']>

/** The book the chat is about: of the new chat, or of one that has begun */
export function useChatBook(session: Session | null | undefined, isNewSession: boolean) {
  const newBook = useUIStore((s) => s.newSessionState.book)
  const setNewSessionState = useUIStore((s) => s.setNewSessionState)
  const sessionId = session?.id
  const setBook = useCallback(
    (book: ChatBook | undefined) => {
      if (isNewSession) setNewSessionState((prev) => ({ ...prev, book }))
      else if (sessionId) void chatStore.updateSession(sessionId, { book })
    },
    [isNewSession, sessionId, setNewSessionState]
  )
  return { book: isNewSession ? newBook : session?.book, setBook }
}
