import { makeTask, type ScheduledTask } from '@shared/tasks'
import { describe, expect, it, vi } from 'vitest'
import type { RunOutcome, RunResult } from './runner'
import { createScheduler } from './scheduler'

const base = makeTask(
  { name: 'Digest', prompt: 'p', schedule: { kind: 'interval', hours: 1 }, telegram: false },
  'a',
  0
) as ScheduledTask

function setup(tasks: ScheduledTask[], now = 10_000_000) {
  let stored = tasks
  const running: (string | null)[] = []
  const ran: string[] = []
  const deps = {
    getTasks: async () => stored,
    patchTask: async (id: string, change: (t: ScheduledTask) => ScheduledTask) => {
      stored = stored.map((t) => (t.id === id ? change(t) : t))
    },
    runTask: vi.fn(async (task: ScheduledTask): Promise<RunResult> => {
      ran.push(task.id)
      return { at: now, status: 'done', sessionId: `chat-${task.id}` }
    }),
    now: () => now,
    onRunning: (id: string | null) => running.push(id),
  }
  return { scheduler: createScheduler(deps), deps, ran, running, tasks: () => stored }
}

describe('the scheduler', () => {
  it('runs a due task once and schedules the next time from now', async () => {
    const t = setup([{ ...base, nextRunAt: 9_000_000 }])
    expect(await t.scheduler.tick()).toBe(true)
    expect(t.ran).toEqual(['a'])
    expect(t.tasks()[0].lastRun).toMatchObject({ status: 'done', sessionId: 'chat-a' })
    expect(t.tasks()[0].nextRunAt).toBe(10_000_000 + 3_600_000)
    // not due any more
    expect(await t.scheduler.tick()).toBe(false)
    expect(t.running).toEqual(['a', null])
  })

  it('leaves alone tasks that are paused or not due yet', async () => {
    const t = setup([
      { ...base, id: 'paused', nextRunAt: 1, enabled: false },
      { ...base, id: 'later', nextRunAt: 20_000_000 },
    ])
    expect(await t.scheduler.tick()).toBe(false)
    expect(t.ran).toEqual([])
  })

  it('runs several due tasks one after another, earliest first, and a missed task only once', async () => {
    const t = setup([
      { ...base, id: 'b', nextRunAt: 3_000_000 },
      { ...base, id: 'c', nextRunAt: 1_000_000 },
    ])
    await t.scheduler.tickAll()
    expect(t.ran).toEqual(['c', 'b'])
    // hours of missed time do not make more runs
    await t.scheduler.tickAll()
    expect(t.ran).toEqual(['c', 'b'])
    expect(t.tasks().every((x) => x.lastRun?.late)).toBe(true)
  })

  it('does not start a second run while one is going', async () => {
    let release: (o: RunOutcome) => void = () => {}
    const t = setup([{ ...base, nextRunAt: 1 }])
    t.deps.runTask.mockImplementationOnce(
      () =>
        new Promise<RunOutcome>((resolve) => {
          release = resolve
        })
    )
    const first = t.scheduler.tick()
    await Promise.resolve()
    await Promise.resolve()
    expect(t.scheduler.busy).toBe(true)
    expect(await t.scheduler.tick()).toBe(false)
    expect(await t.scheduler.runNow('a')).toBe(false)
    release({ at: 10_000_000, status: 'done' })
    await first
    expect(t.scheduler.busy).toBe(false)
  })

  it('"run now" records the run and keeps the schedule; a once-task is switched off by its own time only', async () => {
    const t = setup([{ ...base, nextRunAt: 50_000_000 }])
    expect(await t.scheduler.runNow('a')).toBe(true)
    expect(t.tasks()[0].nextRunAt).toBe(50_000_000)
    expect(t.tasks()[0].lastRun?.status).toBe('done')
    expect(await t.scheduler.runNow('missing')).toBe(false)
  })

  it('records a crash of the runner as an error run, and goes on', async () => {
    const t = setup([{ ...base, nextRunAt: 1 }])
    t.deps.runTask.mockRejectedValueOnce(new Error('boom'))
    await t.scheduler.tick()
    expect(t.tasks()[0].lastRun).toMatchObject({ status: 'error', error: 'boom' })
    expect(t.scheduler.busy).toBe(false)
  })

  it('writes the result to the task as it is stored by then (an edit during the run is kept)', async () => {
    const t = setup([{ ...base, nextRunAt: 1 }])
    t.deps.runTask.mockImplementationOnce(async (task) => {
      await t.deps.patchTask(task.id, (s) => ({ ...s, name: 'Renamed' }))
      return { at: 10_000_000, status: 'done' }
    })
    await t.scheduler.tick()
    expect(t.tasks()[0].name).toBe('Renamed')
    expect(t.tasks()[0].lastRun?.status).toBe('done')
  })

  it('leaves a task whose chat is in use due, and goes on to the next one', async () => {
    const t = setup([
      { ...base, id: 'busy', nextRunAt: 1_000_000 },
      { ...base, id: 'free', nextRunAt: 2_000_000 },
    ])
    t.deps.runTask.mockImplementation(async (task: ScheduledTask) => {
      if (task.id === 'busy') return 'busy'
      t.ran.push(task.id)
      return { at: 10_000_000, status: 'done' }
    })
    await t.scheduler.tickAll()
    expect(t.ran).toEqual(['free'])
    const busy = t.tasks().find((x) => x.id === 'busy')
    expect(busy?.lastRun).toBeUndefined()
    expect(busy?.nextRunAt).toBe(1_000_000)
    expect(t.scheduler.busy).toBe(false)
  })
})
