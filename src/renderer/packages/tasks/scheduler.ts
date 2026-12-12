import { afterRun, dueTasks, LATE_AFTER_MS, type ScheduledTask } from '@shared/tasks'
import type { RunOutcome, RunResult } from './runner'

/**
 * Starts tasks when their time comes, one at a time. The check runs every half minute while the window is up, and
 * once soon after it opens; a task that was due while Rebox was closed runs once then (late), not once per missed
 * time. A task being edited, paused or deleted while it runs is not disturbed: the result is written to the task as it
 * is stored by then.
 */

export interface SchedulerDeps {
  getTasks(): Promise<ScheduledTask[]>
  patchTask(id: string, change: (task: ScheduledTask) => ScheduledTask): Promise<void>
  runTask(task: ScheduledTask, ctx: { late: boolean }): Promise<RunResult>
  now(): number
  onRunning(taskId: string | null): void
}

export const CHECK_EVERY_MS = 30_000
export const FIRST_CHECK_AFTER_MS = 15_000

export function createScheduler(deps: SchedulerDeps) {
  let busy = false
  let timer: ReturnType<typeof setInterval> | undefined
  let first: ReturnType<typeof setTimeout> | undefined

  /** Returns false when the chat of the task was in use: nothing was done and the task stays due */
  async function execute(task: ScheduledTask, scheduled: boolean): Promise<boolean> {
    busy = true
    deps.onRunning(task.id)
    const dueAt = task.nextRunAt ?? deps.now()
    const late = scheduled && deps.now() - dueAt > LATE_AFTER_MS
    try {
      let outcome: RunOutcome
      try {
        const result = await deps.runTask(task, { late })
        if (result === 'busy') return false
        outcome = result
      } catch (err) {
        outcome = { at: deps.now(), status: 'error', error: err instanceof Error ? err.message : String(err) }
      }
      await deps.patchTask(task.id, (stored) =>
        scheduled
          ? afterRun(stored, outcome, dueAt, deps.now())
          : { ...stored, lastRun: { ...outcome, ...(late ? { late: true } : {}) } }
      )
      return true
    } finally {
      busy = false
      deps.onRunning(null)
    }
  }

  /** Runs the task that is due, if any (one whose chat is in use waits, the next one goes); returns whether one ran */
  async function tick(): Promise<boolean> {
    if (busy) return false
    for (const task of dueTasks(await deps.getTasks(), deps.now())) {
      if (await execute(task, true)) return true
    }
    return false
  }

  /** All the tasks that are due, one after another */
  async function tickAll() {
    while (await tick()) {
      /* the next one */
    }
  }

  return {
    tick,
    tickAll,
    /** "Run now": the schedule is not touched */
    async runNow(id: string): Promise<boolean> {
      if (busy) return false
      const task = (await deps.getTasks()).find((t) => t.id === id)
      if (!task) return false
      return execute(task, false)
    },
    get busy() {
      return busy
    },
    start() {
      if (timer) return
      first = setTimeout(() => void tickAll(), FIRST_CHECK_AFTER_MS)
      timer = setInterval(() => void tickAll(), CHECK_EVERY_MS)
    },
    stop() {
      if (first) clearTimeout(first)
      if (timer) clearInterval(timer)
      first = undefined
      timer = undefined
    },
  }
}
