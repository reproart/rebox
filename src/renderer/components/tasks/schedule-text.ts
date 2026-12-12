import type { Schedule } from '@shared/tasks'

type T = (key: string, options?: Record<string, unknown>) => string

/** The days of the week in the order of a week that starts on Monday, as Date#getDay numbers */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]

/** A short name of a weekday in the user's language (2026-12-06 is a Sunday) */
export function weekdayName(day: number, format: 'short' | 'long' = 'short', locale?: string): string {
  return new Date(2026, 11, 6 + day).toLocaleDateString(locale, { weekday: format })
}

export function formatDateTime(at: number, locale?: string): string {
  return new Date(at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
}

/** "Every day at 08:00": the schedule in words */
export function describeSchedule(schedule: Schedule, t: T, locale?: string): string {
  switch (schedule.kind) {
    case 'daily':
      return t('Every day at {{time}}', { time: schedule.time })
    case 'weekdays':
      return t('On weekdays at {{time}}', { time: schedule.time })
    case 'weekly': {
      const days = WEEK_ORDER.filter((d) => schedule.days.includes(d))
        .map((d) => weekdayName(d, 'short', locale))
        .join(', ')
      return t('On {{days}} at {{time}}', { days, time: schedule.time })
    }
    case 'interval':
      return t('Every {{hours}} h', { hours: schedule.hours })
    case 'once':
      return t('Once, {{date}}', { date: formatDateTime(schedule.at, locale) })
  }
}

/** Date and time of a `datetime-local` field (local time) to milliseconds, and back */
export function fromLocalInput(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!m) return null
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime()
}

export function toLocalInput(at: number): string {
  const d = new Date(at)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}
