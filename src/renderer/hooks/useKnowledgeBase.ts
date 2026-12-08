import type { KnowledgeBase } from '@shared/types'
import type { SessionZimBook } from '@shared/zim'
import { useAtomValue } from 'jotai'
import { useCallback } from 'react'
import * as atoms from '@/stores/atoms'
import { useUIStore } from '@/stores/uiStore'

/** Knowledge bases attached to the current (or the new) session: several at once */
export function useKnowledgeBase({ isNewSession }: { isNewSession: boolean }) {
  const currentSessionId = useAtomValue(atoms.currentSessionIdAtom)

  const newSessionState = useUIStore((s) => s.newSessionState)
  const setNewSessionState = useUIStore((s) => s.setNewSessionState)
  const sessionKnowledgeBaseMap = useUIStore((s) => s.sessionKnowledgeBaseMap)
  const setSessionKnowledgeBases = useUIStore((s) => s.setSessionKnowledgeBases)

  const knowledgeBases =
    (isNewSession
      ? newSessionState.knowledgeBases
      : currentSessionId
        ? sessionKnowledgeBaseMap[currentSessionId]
        : undefined) ?? []
  const setKnowledgeBases = useCallback(
    (value: Pick<KnowledgeBase, 'id' | 'name'>[]) => {
      if (isNewSession) {
        setNewSessionState((prev) => ({ ...prev, knowledgeBases: value }))
      } else if (currentSessionId) {
        setSessionKnowledgeBases(currentSessionId, value)
      }
    },
    [currentSessionId, isNewSession, setNewSessionState, setSessionKnowledgeBases]
  )
  return { knowledgeBases, setKnowledgeBases }
}

/** ZIM books attached to the current (or the new) session */
export function useSessionZimBooks({ isNewSession }: { isNewSession: boolean }) {
  const currentSessionId = useAtomValue(atoms.currentSessionIdAtom)
  const newSessionState = useUIStore((s) => s.newSessionState)
  const setNewSessionState = useUIStore((s) => s.setNewSessionState)
  const sessionZimMap = useUIStore((s) => s.sessionZimMap)
  const setSessionZimBooks = useUIStore((s) => s.setSessionZimBooks)

  const zimBooks =
    (isNewSession ? newSessionState.zimBooks : currentSessionId ? sessionZimMap[currentSessionId] : undefined) ?? []
  const setZimBooks = useCallback(
    (books: SessionZimBook[]) => {
      if (isNewSession) {
        setNewSessionState((prev) => ({ ...prev, zimBooks: books }))
      } else if (currentSessionId) {
        setSessionZimBooks(currentSessionId, books)
      }
    },
    [currentSessionId, isNewSession, setNewSessionState, setSessionZimBooks]
  )
  return { zimBooks, setZimBooks }
}
