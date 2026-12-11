import type { SessionMetaRecord } from '@shared/types'
import { describe, expect, it } from 'vitest'
import { activityGroup, withActivityHeaders } from './session-groups'

const DAY = 24 * 60 * 60 * 1000
// Thursday 2026-12-10, 15:30 local time
const now = new Date(2026, 11, 10, 15, 30)
const at = (daysAgo: number, hour = 12) => new Date(2026, 11, 10 - daysAgo, hour).getTime()

const session = (id: string, sortOrder: number, starred = false): SessionMetaRecord =>
  ({ id, name: id, sortOrder, starred, createdAt: sortOrder }) as SessionMetaRecord

describe('the group of a moment', () => {
  it('goes by calendar days of the local time, not by 24 hours', () => {
    expect(activityGroup(at(0, 0), now)).toBe('today')
    expect(activityGroup(now.getTime(), now)).toBe('today')
    expect(activityGroup(at(1, 23), now)).toBe('yesterday')
    expect(activityGroup(at(2, 12), now)).toBe('week')
    expect(activityGroup(at(7, 12), now)).toBe('week')
    expect(activityGroup(at(8, 12), now)).toBe('month')
    expect(activityGroup(at(30, 12), now)).toBe('month')
    expect(activityGroup(at(31, 12), now)).toBe('older')
    expect(activityGroup(0, now)).toBe('older')
  })

  it('takes a moment in the future (a clock that was off) as today', () => {
    expect(activityGroup(now.getTime() + 3 * DAY, now)).toBe('today')
  })
})

describe('the list with headings', () => {
  it('puts a heading before each group that has chats, pinned chats first', () => {
    const list = [
      session('pin', at(40), true),
      session('now', at(0)),
      session('earlier today', at(0, 3)),
      session('yesterday', at(1)),
      session('last month', at(15)),
      session('old', at(90)),
    ]
    const entries = withActivityHeaders(list, now)
    expect(entries.map((e) => (e.type === 'header' ? `# ${e.key}` : e.session.id))).toEqual([
      '# pinned',
      'pin',
      '# today',
      'now',
      'earlier today',
      '# yesterday',
      'yesterday',
      '# month',
      'last month',
      '# older',
      'old',
    ])
  })

  it('has no heading for a group with no chats, and none at all for an empty list', () => {
    expect(withActivityHeaders([], now)).toEqual([])
    const entries = withActivityHeaders([session('a', at(0)), session('b', at(40))], now)
    expect(entries.filter((e) => e.type === 'header').map((e) => (e as { key: string }).key)).toEqual([
      'today',
      'older',
    ])
  })

  it('keeps the chats in the order it was given', () => {
    const entries = withActivityHeaders([session('b', at(0, 14)), session('a', at(0, 9))], now)
    expect(entries.flatMap((e) => (e.type === 'session' ? [e.session.id] : []))).toEqual(['b', 'a'])
  })
})
