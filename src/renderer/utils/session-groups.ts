import type { SessionMetaRecord } from '@shared/types'

/**
 * The chat list ordered by activity is cut into groups under headings, as messengers do: pinned chats, then today,
 * yesterday, the last 7 days, the last 30 days and earlier. A chat's place in time is its order key (the moment a
 * message was last sent in it, see moveSessionToTop in chatStore.ts).
 */

export type ActivityGroupKey = 'pinned' | 'today' | 'yesterday' | 'week' | 'month' | 'older'

export type ListEntry = { type: 'header'; key: ActivityGroupKey } | { type: 'session'; session: SessionMetaRecord }

const DAY = 24 * 60 * 60 * 1000

/** The group of a moment, by calendar days of the local time */
export function activityGroup(time: number, now: Date): Exclude<ActivityGroupKey, 'pinned'> {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (time >= startOfToday) return 'today'
  if (time >= startOfToday - DAY) return 'yesterday'
  if (time >= startOfToday - 7 * DAY) return 'week'
  if (time >= startOfToday - 30 * DAY) return 'month'
  return 'older'
}

/** The sessions (already in list order, pinned first) with a heading before each group that has any */
export function withActivityHeaders(sessions: SessionMetaRecord[], now = new Date()): ListEntry[] {
  const out: ListEntry[] = []
  let current: ActivityGroupKey | null = null
  for (const session of sessions) {
    const key: ActivityGroupKey = session.starred ? 'pinned' : activityGroup(session.sortOrder, now)
    if (key !== current) {
      out.push({ type: 'header', key })
      current = key
    }
    out.push({ type: 'session', session })
  }
  return out
}
