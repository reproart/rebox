/**
 * Scheduled tasks: a prompt that Rebox runs by itself at the times the user chose, in a new chat each time, and
 * (when asked) sends the answer to the linked Telegram account. The chat is run by the window (see
 * src/renderer/packages/tasks), so a task runs only while Rebox is running; closing the window hides it when there are tasks (see background.ts). Times are the computer's
 * local time.
 */

export type Schedule =
  | { kind: 'daily'; time: string }
  | { kind: 'weekdays'; time: string }
  /** days of the week as Date#getDay: 0 is Sunday */
  | { kind: 'weekly'; days: number[]; time: string }
  | { kind: 'interval'; hours: number }
  | { kind: 'once'; at: number }

export type ScheduleKind = Schedule['kind']

export interface TaskRun {
  at: number
  status: 'done' | 'error'
  /** the chat the run made */
  sessionId?: string
  error?: string
  /** the run started long after its time (the computer slept or Rebox was closed) */
  late?: boolean
  /** what became of the answer for Telegram, when the task sends it */
  telegram?: 'sent' | 'not-sent'
}

export interface ScheduledTask {
  id: string
  name: string
  prompt: string
  /** a copilot that answers in its own way (see copilot-call.ts); unset: the chat as it is by default */
  copilotId?: string
  /**
   * The chat the task asks in, with its model, web search and other tools as the user set them. Unset: every run
   * makes a new chat, which has the defaults (web search is off there).
   */
  chatId?: string
  /** In a chat of its own choice: every run starts a new chapter, so the model does not read the earlier runs */
  freshChapter?: boolean
  schedule: Schedule
  enabled: boolean
  /** the answer is sent to the linked Telegram account */
  telegram: boolean
  createdAt: number
  /** the model made it (Core's task_create), not the user: shown as such, and counted against a limit */
  createdBy?: 'model'
  /** when it runs next; null: never again (a task that ran once) */
  nextRunAt: number | null
  lastRun?: TaskRun
}

/** What waits for its time, for the main process: closing the window asks about it, the tray menu names the next one */
export function waitingTasks(tasks: ScheduledTask[]): { count: number; next?: { name: string; at: number } } {
  const waiting = tasks
    .flatMap((t) => (t.enabled && t.nextRunAt !== null ? [{ name: t.name, at: t.nextRunAt }] : []))
    .sort((a, b) => a.at - b.at)
  return { count: waiting.length, ...(waiting[0] ? { next: waiting[0] } : {}) }
}

export const TASK_NAME_MAX = 120
export const TASK_PROMPT_MAX = 20_000
export const TASKS_MAX = 200
export const INTERVAL_HOURS_MAX = 24 * 14
/** A run that starts later than this after its time is marked late */
export const LATE_AFTER_MS = 10 * 60 * 1000
/** A run is stopped after this long, so that one task cannot hold up the others for ever */
export const TASK_TIMEOUT_MS = 20 * 60 * 1000

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/

export const isValidTime = (time: unknown): time is string => typeof time === 'string' && TIME.test(time)

/** The schedule if it is valid (times as HH:MM, days 0–6, hours in range), cleaned; null otherwise */
export function cleanSchedule(raw: unknown): Schedule | null {
  if (!raw || typeof raw !== 'object') return null
  const s = raw as Record<string, unknown>
  switch (s.kind) {
    case 'daily':
    case 'weekdays':
      return isValidTime(s.time) ? { kind: s.kind, time: s.time } : null
    case 'weekly': {
      if (!isValidTime(s.time) || !Array.isArray(s.days)) return null
      const days = [...new Set(s.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
      return days.length > 0 ? { kind: 'weekly', days, time: s.time } : null
    }
    case 'interval': {
      const hours = Number(s.hours)
      return Number.isInteger(hours) && hours >= 1 && hours <= INTERVAL_HOURS_MAX ? { kind: 'interval', hours } : null
    }
    case 'once':
      return typeof s.at === 'number' && Number.isFinite(s.at) ? { kind: 'once', at: s.at } : null
    default:
      return null
  }
}

/** The first moment after `after` at which the schedule fires, in local time; null when it never does again */
export function nextRunAfter(schedule: Schedule, after: number): number | null {
  switch (schedule.kind) {
    case 'once':
      return schedule.at > after ? schedule.at : null
    case 'interval':
      return after + schedule.hours * 3_600_000
    case 'daily':
    case 'weekdays':
    case 'weekly': {
      const [h, m] = schedule.time.split(':').map(Number)
      const allowed = (day: number) =>
        schedule.kind === 'daily'
          ? true
          : schedule.kind === 'weekdays'
            ? day >= 1 && day <= 5
            : schedule.days.includes(day)
      // at most a week ahead covers every pattern
      for (let offset = 0; offset <= 7; offset++) {
        const candidate = new Date(after)
        candidate.setDate(candidate.getDate() + offset)
        candidate.setHours(h, m, 0, 0)
        if (candidate.getTime() > after && allowed(candidate.getDay())) return candidate.getTime()
      }
      return null
    }
  }
}

export interface TaskInput {
  name: string
  prompt: string
  copilotId?: string
  chatId?: string
  freshChapter?: boolean
  schedule: Schedule
  telegram: boolean
  createdBy?: 'model'
}

/** A new task from the form, or null when the name, the prompt or the schedule is missing */
export function makeTask(input: TaskInput, id: string, now = Date.now()): ScheduledTask | null {
  const name = input.name.trim().slice(0, TASK_NAME_MAX)
  const prompt = input.prompt.replace(/\r\n?/g, '\n').trim().slice(0, TASK_PROMPT_MAX)
  const schedule = cleanSchedule(input.schedule)
  if (!name || !prompt || !schedule) return null
  return {
    id,
    name,
    prompt,
    ...(input.copilotId ? { copilotId: input.copilotId } : {}),
    ...(input.chatId ? { chatId: input.chatId, freshChapter: input.freshChapter !== false } : {}),
    schedule,
    enabled: true,
    telegram: input.telegram,
    createdAt: now,
    ...(input.createdBy === 'model' ? { createdBy: 'model' as const } : {}),
    nextRunAt: nextRunAfter(schedule, now),
  }
}

/** The tasks of whatever was stored or imported: only valid ones, each id once, in the order they were made */
export function cleanTasks(raw: unknown): ScheduledTask[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: ScheduledTask[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const t = item as Partial<ScheduledTask>
    const schedule = cleanSchedule(t.schedule)
    if (typeof t.id !== 'string' || !t.id || seen.has(t.id) || !schedule) continue
    if (typeof t.name !== 'string' || !t.name.trim() || typeof t.prompt !== 'string' || !t.prompt.trim()) continue
    seen.add(t.id)
    const run = t.lastRun
    out.push({
      id: t.id,
      name: t.name.trim().slice(0, TASK_NAME_MAX),
      prompt: t.prompt.slice(0, TASK_PROMPT_MAX),
      ...(typeof t.copilotId === 'string' && t.copilotId ? { copilotId: t.copilotId } : {}),
      ...(typeof t.chatId === 'string' && t.chatId ? { chatId: t.chatId, freshChapter: t.freshChapter !== false } : {}),
      schedule,
      enabled: t.enabled !== false,
      telegram: t.telegram === true,
      createdAt: typeof t.createdAt === 'number' ? t.createdAt : 0,
      ...(t.createdBy === 'model' ? { createdBy: 'model' as const } : {}),
      nextRunAt: typeof t.nextRunAt === 'number' ? t.nextRunAt : null,
      ...(run && typeof run.at === 'number' && (run.status === 'done' || run.status === 'error')
        ? {
            lastRun: {
              at: run.at,
              status: run.status,
              ...(typeof run.sessionId === 'string' ? { sessionId: run.sessionId } : {}),
              ...(typeof run.error === 'string' ? { error: run.error.slice(0, 500) } : {}),
              ...(run.late === true ? { late: true } : {}),
              ...(run.telegram === 'sent' || run.telegram === 'not-sent' ? { telegram: run.telegram } : {}),
            },
          }
        : {}),
    })
  }
  return out.slice(0, TASKS_MAX)
}

/** Tasks whose time has come, the earliest first */
export function dueTasks(tasks: ScheduledTask[], now: number): ScheduledTask[] {
  return tasks
    .filter((t) => t.enabled && t.nextRunAt !== null && t.nextRunAt <= now)
    .sort((a, b) => (a.nextRunAt ?? 0) - (b.nextRunAt ?? 0))
}

/**
 * What a task looks like after a run that began at `startedAt` for the time `dueAt`: the next time is counted from
 * now (so a computer that slept does not run the missed times one after another), and a task that was to run once
 * is switched off.
 */
export function afterRun(task: ScheduledTask, run: Omit<TaskRun, 'late'>, dueAt: number, now: number): ScheduledTask {
  const next = nextRunAfter(task.schedule, now)
  return {
    ...task,
    lastRun: { ...run, ...(run.at - dueAt > LATE_AFTER_MS ? { late: true } : {}) },
    nextRunAt: next,
    enabled: task.schedule.kind === 'once' ? false : task.enabled,
  }
}

/** What goes to Telegram first: which task this is */
export function taskHeader(task: Pick<ScheduledTask, 'name'>, late: boolean): string {
  return `⏰ ${task.name}${late ? ' (missed its time, ran later)' : ''}`
}

// ── tasks the model makes (Core's task_create) ───────────────────────────────────────────────────────────────────────

/** How many tasks the model may have made at a time: it cannot fill the list with its own work */
export const MODEL_TASKS_MAX = 10
/** On the autopilot (nobody sees a task before it exists) the model may make this many new tasks in an hour */
export const AUTOPILOT_TASKS_PER_HOUR = 3
/** The model's prompt for a task: a task is a short instruction, not a document */
export const MODEL_TASK_PROMPT_MAX = 4000
/** A task that runs once may be at most this far ahead */
export const MODEL_TASK_HORIZON_MS = 366 * 24 * 3_600_000

export const MODEL_TASK_REPEATS = ['once', 'daily', 'weekdays', 'weekly', 'every_hours'] as const

export interface ModelTaskArgs {
  name: string
  prompt: string
  repeat: (typeof MODEL_TASK_REPEATS)[number]
  /** HH:MM, local time (daily, weekdays, weekly) */
  time?: string
  /** 0 is Sunday (weekly) */
  days?: number[]
  hours?: number
  /** "YYYY-MM-DD HH:MM", local time (once) */
  at?: string
  telegram?: boolean
}

const LOCAL_DATETIME = /^(\d{4})-(\d{2})-(\d{2})[ T]([01]\d|2[0-3]):([0-5]\d)$/

/** What the model asked for as a task input, or why it cannot be a task (said to the model in words) */
export function modelTaskInput(
  args: ModelTaskArgs,
  now: number
): { ok: true; input: TaskInput } | { ok: false; message: string } {
  const name = (args.name ?? '').trim()
  const prompt = (args.prompt ?? '').trim()
  if (!name) return { ok: false, message: 'The task needs a name.' }
  if (!prompt) return { ok: false, message: 'The task needs a prompt.' }
  if (prompt.length > MODEL_TASK_PROMPT_MAX) {
    return { ok: false, message: `The prompt is too long: at most ${MODEL_TASK_PROMPT_MAX} characters.` }
  }
  let schedule: Schedule | null = null
  switch (args.repeat) {
    case 'once': {
      const m = LOCAL_DATETIME.exec(args.at ?? '')
      if (!m) return { ok: false, message: 'For "once" give at as local "YYYY-MM-DD HH:MM".' }
      const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime()
      if (!(at > now)) return { ok: false, message: 'That time is already past.' }
      if (at > now + MODEL_TASK_HORIZON_MS) return { ok: false, message: 'A task can be at most a year ahead.' }
      schedule = { kind: 'once', at }
      break
    }
    case 'daily':
    case 'weekdays':
      schedule = cleanSchedule({ kind: args.repeat, time: args.time })
      if (!schedule) return { ok: false, message: `For "${args.repeat}" give time as HH:MM (24 hours).` }
      break
    case 'weekly':
      schedule = cleanSchedule({ kind: 'weekly', days: args.days, time: args.time })
      if (!schedule) return { ok: false, message: 'For "weekly" give days (0 is Sunday … 6) and time as HH:MM.' }
      break
    case 'every_hours':
      schedule = cleanSchedule({ kind: 'interval', hours: args.hours })
      if (!schedule) {
        return { ok: false, message: `For "every_hours" give whole hours, 1 to ${INTERVAL_HOURS_MAX}.` }
      }
      break
    default:
      return { ok: false, message: `repeat must be one of: ${MODEL_TASK_REPEATS.join(', ')}.` }
  }
  return {
    ok: true,
    input: { name, prompt, schedule, telegram: args.telegram === true, createdBy: 'model' },
  }
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** A schedule in words, for the dialog and the tool results */
export function scheduleText(schedule: Schedule): string {
  switch (schedule.kind) {
    case 'daily':
      return `every day at ${schedule.time}`
    case 'weekdays':
      return `on weekdays at ${schedule.time}`
    case 'weekly':
      return `every ${schedule.days.map((d) => DAY_NAMES[d]).join(', ')} at ${schedule.time}`
    case 'interval':
      return `every ${schedule.hours} h`
    case 'once': {
      const d = new Date(schedule.at)
      const p = (n: number) => String(n).padStart(2, '0')
      return `once, ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
    }
  }
}

/** The tasks the model made that are still there */
export const modelTaskCount = (tasks: ScheduledTask[]): number => tasks.filter((t) => t.createdBy === 'model').length
