import { cleanTasks, makeTask, nextRunAfter, type ScheduledTask, TASKS_MAX, type TaskInput } from '@shared/tasks'
import { getDefaultStore, useAtom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { useCallback, useMemo } from 'react'
import { v4 as uuidv4 } from 'uuid'
import storage, { StorageKey } from '@/storage'

const tasksAtom = atomWithStorage<ScheduledTask[]>(StorageKey.Tasks, [], storage)

/** The tasks as they are now (for the scheduler, which has no component to subscribe from) */
export async function getTasks(): Promise<ScheduledTask[]> {
  return cleanTasks(await getDefaultStore().get(tasksAtom))
}

/** Calls back with the tasks as they are now and after every change; returns how to stop */
export function watchTasks(onChange: (tasks: ScheduledTask[]) => void): () => void {
  const store = getDefaultStore()
  const tell = () => void Promise.resolve(store.get(tasksAtom)).then((tasks) => onChange(cleanTasks(tasks)))
  const stop = store.sub(tasksAtom, tell)
  tell()
  return stop
}

/** Adds a task made outside the page (the model's task_create); null when the input is not a task */
export async function addTaskNow(input: TaskInput): Promise<ScheduledTask | null> {
  const task = makeTask(input, uuidv4())
  if (!task) return null
  const store = getDefaultStore()
  await store.set(tasksAtom, [...cleanTasks(await store.get(tasksAtom)), task].slice(0, TASKS_MAX))
  return task
}

/** Removes a task made outside the page; false when it is already gone */
export async function removeTaskNow(id: string): Promise<boolean> {
  const store = getDefaultStore()
  const tasks = cleanTasks(await store.get(tasksAtom))
  if (!tasks.some((t) => t.id === id)) return false
  await store.set(
    tasksAtom,
    tasks.filter((t) => t.id !== id)
  )
  return true
}

/** Changes one task as it is stored now; nothing happens when the task is gone */
export async function patchTask(id: string, change: (task: ScheduledTask) => ScheduledTask): Promise<void> {
  const store = getDefaultStore()
  const tasks = cleanTasks(await store.get(tasksAtom))
  if (!tasks.some((t) => t.id === id)) return
  await store.set(
    tasksAtom,
    tasks.map((t) => (t.id === id ? change(t) : t))
  )
}

/** A task changed by the user: its next time is counted again from now */
export function edited(task: ScheduledTask, input: TaskInput, now = Date.now()): ScheduledTask {
  const made = makeTask(input, task.id, now)
  if (!made) return task
  return {
    ...task,
    name: made.name,
    prompt: made.prompt,
    copilotId: made.copilotId,
    chatId: made.chatId,
    freshChapter: made.freshChapter,
    schedule: made.schedule,
    telegram: made.telegram,
    nextRunAt: task.enabled ? made.nextRunAt : task.nextRunAt,
  }
}

/** The user's scheduled tasks (see shared/tasks.ts), kept in the app's storage */
export function useTasks() {
  const [stored, setTasks] = useAtom(tasksAtom)
  const tasks = useMemo(() => cleanTasks(stored), [stored])

  const add = useCallback(
    async (input: TaskInput): Promise<ScheduledTask | null> => {
      const task = makeTask(input, uuidv4())
      if (!task) return null
      await setTasks(async (prev) => [...cleanTasks(await prev), task].slice(0, TASKS_MAX))
      return task
    },
    [setTasks]
  )

  const update = useCallback(
    async (id: string, input: TaskInput) => {
      await setTasks(async (prev) => cleanTasks(await prev).map((t) => (t.id === id ? edited(t, input) : t)))
    },
    [setTasks]
  )

  /** Pausing keeps the task; switching it on counts its next time from now (a paused task does not catch up) */
  const setEnabled = useCallback(
    async (id: string, enabled: boolean) => {
      await setTasks(async (prev) =>
        cleanTasks(await prev).map((t) =>
          t.id === id ? { ...t, enabled, nextRunAt: enabled ? nextRunAfter(t.schedule, Date.now()) : t.nextRunAt } : t
        )
      )
    },
    [setTasks]
  )

  const remove = useCallback(
    async (id: string) => {
      await setTasks(async (prev) => cleanTasks(await prev).filter((t) => t.id !== id))
    },
    [setTasks]
  )

  return { tasks, add, update, setEnabled, remove }
}
