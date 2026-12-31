import { markRunsSeen } from '@shared/home'
import type { ScheduledTask } from '@shared/tasks'
import { useCallback, useEffect } from 'react'
import { uiStore, useUIStore } from '@/stores/uiStore'
import { useTasks } from './useTasks'

/** Which results of tasks the user has seen: the start screen shows the others */
export function useSeenRuns() {
  const { tasks } = useTasks()
  const seen = useUIStore((s) => s.seenRuns)
  const markSeen = useCallback(
    (runs: ScheduledTask[]) =>
      uiStore.setState((state) => {
        const seenRuns = markRunsSeen(state.seenRuns, runs, tasks)
        return seenRuns === state.seenRuns ? state : { seenRuns }
      }),
    [tasks]
  )
  return { tasks, seen, markSeen }
}

/** A result is seen when its chat is open, however the user came there */
export function useChatRunsSeen(sessionId: string) {
  const { tasks, markSeen } = useSeenRuns()
  useEffect(() => {
    markSeen(tasks.filter((t) => t.lastRun?.sessionId === sessionId))
  }, [tasks, sessionId, markSeen])
}
