import { describe, expect, it } from 'vitest'
import {
  afterRun,
  cleanSchedule,
  cleanTasks,
  dueTasks,
  LATE_AFTER_MS,
  makeTask,
  nextRunAfter,
  type Schedule,
  type ScheduledTask,
  taskHeader,
} from './tasks'

// local times: the tests build their dates the way the code does
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0).getTime()

describe('nextRunAfter', () => {
  it('daily: today when the time is still ahead, tomorrow when it has passed', () => {
    const daily = { kind: 'daily', time: '08:30' } as const
    expect(nextRunAfter(daily, at(2026, 12, 12, 7, 0))).toBe(at(2026, 12, 12, 8, 30))
    expect(nextRunAfter(daily, at(2026, 12, 12, 8, 30))).toBe(at(2026, 12, 13, 8, 30))
    expect(nextRunAfter(daily, at(2026, 12, 12, 9, 0))).toBe(at(2026, 12, 13, 8, 30))
  })

  it('weekdays: skips the weekend (12 Dec 2026 is a Saturday)', () => {
    const weekdays = { kind: 'weekdays', time: '09:00' } as const
    expect(new Date(at(2026, 12, 12, 10, 0)).getDay()).toBe(6)
    expect(nextRunAfter(weekdays, at(2026, 12, 12, 10, 0))).toBe(at(2026, 12, 14, 9, 0))
    expect(nextRunAfter(weekdays, at(2026, 12, 11, 8, 0))).toBe(at(2026, 12, 11, 9, 0))
  })

  it('weekly: the next chosen day, a week ahead at most', () => {
    const weekly: Schedule = { kind: 'weekly', days: [3], time: '12:00' } // Wednesday
    expect(nextRunAfter(weekly, at(2026, 12, 12, 10, 0))).toBe(at(2026, 12, 16, 12, 0))
    expect(nextRunAfter(weekly, at(2026, 12, 16, 12, 0))).toBe(at(2026, 12, 23, 12, 0))
  })

  it('interval counts from the moment given, once counts only while it is ahead', () => {
    expect(nextRunAfter({ kind: 'interval', hours: 6 }, 1000)).toBe(1000 + 6 * 3_600_000)
    expect(nextRunAfter({ kind: 'once', at: 5000 }, 1000)).toBe(5000)
    expect(nextRunAfter({ kind: 'once', at: 5000 }, 5000)).toBeNull()
  })
})

describe('cleanSchedule', () => {
  it('keeps valid schedules and refuses the rest', () => {
    expect(cleanSchedule({ kind: 'daily', time: '07:05' })).toEqual({ kind: 'daily', time: '07:05' })
    expect(cleanSchedule({ kind: 'daily', time: '7:5' })).toBeNull()
    expect(cleanSchedule({ kind: 'daily', time: '24:00' })).toBeNull()
    expect(cleanSchedule({ kind: 'weekly', days: [5, 1, 1, 9], time: '10:00' })).toEqual({
      kind: 'weekly',
      days: [1, 5],
      time: '10:00',
    })
    expect(cleanSchedule({ kind: 'weekly', days: [], time: '10:00' })).toBeNull()
    expect(cleanSchedule({ kind: 'interval', hours: 0 })).toBeNull()
    expect(cleanSchedule({ kind: 'interval', hours: 2.5 })).toBeNull()
    expect(cleanSchedule({ kind: 'interval', hours: 3 })).toEqual({ kind: 'interval', hours: 3 })
    expect(cleanSchedule({ kind: 'once', at: 'x' })).toBeNull()
    expect(cleanSchedule(null)).toBeNull()
  })
})

describe('tasks', () => {
  const input = {
    name: ' Digest ',
    prompt: ' Summarize the news ',
    schedule: { kind: 'daily', time: '08:00' } as const,
  }

  it('makes a task with its next time, and refuses an empty name, prompt or a bad schedule', () => {
    const now = at(2026, 12, 12, 7, 0)
    const task = makeTask({ ...input, telegram: true }, 't1', now)
    expect(task).toMatchObject({
      id: 't1',
      name: 'Digest',
      prompt: 'Summarize the news',
      enabled: true,
      telegram: true,
    })
    expect(task?.nextRunAt).toBe(at(2026, 12, 12, 8, 0))
    expect(makeTask({ ...input, name: ' ', telegram: false }, 't2')).toBeNull()
    expect(makeTask({ ...input, prompt: '', telegram: false }, 't3')).toBeNull()
    expect(makeTask({ ...input, schedule: { kind: 'daily', time: 'x' }, telegram: false }, 't4')).toBeNull()
  })

  it('cleans what was stored: invalid items and repeated ids go', () => {
    const good = makeTask({ ...input, telegram: false }, 'a', 1) as ScheduledTask
    const out = cleanTasks([good, { ...good }, { ...good, id: 'b', schedule: { kind: 'nope' } }, 5, null, { id: 'c' }])
    expect(out.map((t) => t.id)).toEqual(['a'])
    expect(cleanTasks('x')).toEqual([])
  })

  it('finds the due tasks, earliest first, leaving out paused ones', () => {
    const base = makeTask({ ...input, telegram: false }, 'a', 0) as ScheduledTask
    const tasks = [
      { ...base, id: 'late', nextRunAt: 300 },
      { ...base, id: 'early', nextRunAt: 100 },
      { ...base, id: 'paused', nextRunAt: 50, enabled: false },
      { ...base, id: 'future', nextRunAt: 1000 },
      { ...base, id: 'never', nextRunAt: null },
    ]
    expect(dueTasks(tasks, 500).map((t) => t.id)).toEqual(['early', 'late'])
  })

  it('counts the next time from now after a run, marks a late run, and switches a once-task off', () => {
    const daily = makeTask({ ...input, telegram: false }, 'a', at(2026, 12, 10, 0, 0)) as ScheduledTask
    const due = at(2026, 12, 12, 8, 0)
    const started = at(2026, 12, 12, 15, 0)
    const after = afterRun(daily, { at: started, status: 'done', sessionId: 's1' }, due, started)
    expect(after.nextRunAt).toBe(at(2026, 12, 13, 8, 0))
    expect(after.lastRun).toMatchObject({ status: 'done', sessionId: 's1', late: true })
    const onTime = afterRun(daily, { at: due + 5000, status: 'done' }, due, due + 5000)
    expect(onTime.lastRun?.late).toBeUndefined()
    expect(due + LATE_AFTER_MS).toBeGreaterThan(due + 5000)

    const once = makeTask(
      { ...input, schedule: { kind: 'once', at: at(2026, 12, 20, 9, 0) }, telegram: false },
      'o',
      at(2026, 12, 12, 0, 0)
    ) as ScheduledTask
    const done = afterRun(
      once,
      { at: at(2026, 12, 20, 9, 0), status: 'done' },
      at(2026, 12, 20, 9, 0),
      at(2026, 12, 20, 9, 1)
    )
    expect(done.enabled).toBe(false)
    expect(done.nextRunAt).toBeNull()
  })

  it('keeps the chat of a task (a new chapter by default), and nothing of it for a task that makes chats', () => {
    const bound = makeTask({ ...input, chatId: 'chat-1', telegram: false }, 'b', 1) as ScheduledTask
    expect(bound).toMatchObject({ chatId: 'chat-1', freshChapter: true })
    const kept = makeTask({ ...input, chatId: 'chat-1', freshChapter: false, telegram: false }, 'c', 1) as ScheduledTask
    expect(kept.freshChapter).toBe(false)
    expect(makeTask({ ...input, telegram: false }, 'n', 1)).not.toHaveProperty('chatId')
    expect(cleanTasks([bound, kept])[1]).toMatchObject({ chatId: 'chat-1', freshChapter: false })
  })

  it('names the task first in what goes to Telegram', () => {
    expect(taskHeader({ name: 'Digest' }, false)).toBe('⏰ Digest')
    expect(taskHeader({ name: 'Digest' }, true)).toContain('missed its time')
  })
})
