import { createStore, useStore } from 'zustand'
import { waitingTasks } from '@shared/tasks'
import type { CopilotDetail } from '@shared/types'
import platform from '@/platform'
import storage, { StorageKey } from '@/storage'
import { onReplyDone } from '@/stores/replyEvents'
import { makeCopilotCall } from '../copilot-call'
import { createTaskRunner } from './runner'
import { createScheduler } from './scheduler'
import { markTelegram } from '../telegram/mark'

/** Which task is running now (the tasks page shows it); undefined when none */
const runningStore = createStore<{ taskId: string | null }>(() => ({ taskId: null }))
export const useRunningTask = () => useStore(runningStore, (s) => s.taskId)

type Scheduler = ReturnType<typeof createScheduler>
let scheduler: Promise<Scheduler> | undefined
let watching: (() => void) | undefined

async function build(): Promise<Scheduler> {
  const [
    { getTasks, patchTask },
    chatStore,
    { submitNewUserMessage, refreshContextAndCreateNewThread },
    { initEmptyChatSession },
  ] = await Promise.all([
    import('@/hooks/useTasks'),
    import('@/stores/chatStore'),
    import('@/stores/sessionActions'),
    import('@/stores/sessionHelpers'),
  ])
  const invoke = (channel: string, ...args: unknown[]) => window.electronAPI.invoke(channel, ...args)
  const runTask = createTaskRunner({
    now: () => Date.now(),
    createChat: async (name) => (await chatStore.createSession({ ...initEmptyChatSession(), name })).id,
    prepareChat: async (sessionId, freshChapter) => {
      const [session, messages] = await Promise.all([
        chatStore.getSession(sessionId),
        chatStore.listMessages(sessionId),
      ])
      if (!session) return 'missing'
      if (messages.some((m) => m.generating)) return 'busy'
      // a chapter only when there is something to leave behind
      if (freshChapter && messages.some((m) => m.role !== 'system')) await refreshContextAndCreateNewThread(sessionId)
      return 'ready'
    },
    getCopilot: async (id) => {
      const copilots = (await storage.getItem<CopilotDetail[]>(StorageKey.MyCopilots, [])) ?? []
      return copilots.find((c) => c.id === id)
    },
    makeCopilotCall: (copilot) => makeCopilotCall(copilot),
    submit: (sessionId, message) => submitNewUserMessage(sessionId, { newUserMsg: message, needGenerating: true }),
    onReplyDone,
    abort: async (sessionId) => {
      const session = await chatStore.getSession(sessionId)
      for (const m of session?.messages ?? []) m?.cancel?.()
    },
    telegramState: async () => {
      const status = (await invoke('telegram:status').catch(() => undefined)) as { answerPrompt?: string } | undefined
      return { answerPrompt: status?.answerPrompt ?? '' }
    },
    notifyTelegram: async (text) => (await invoke('telegram:notify', text)) === true,
    markTelegram: (sessionId, messageId) => markTelegram(sessionId, messageId),
    formatDate: (at) =>
      new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
  })
  return createScheduler({
    getTasks,
    patchTask,
    runTask: async (task, ctx) => {
      const outcome = await runTask(task, ctx)
      if (outcome === 'busy') return outcome
      try {
        // a quiet note from the system, for someone who is not looking at the window
        const note = new Notification(task.name, {
          body: outcome.status === 'done' ? 'Done' : (outcome.error ?? 'Failed'),
          silent: true,
        })
        note.onclick = () => {
          void invoke('background:show')
          const { sessionId } = outcome
          if (sessionId) void import('@/stores/session/crud').then((m) => m.switchCurrentSession(sessionId))
        }
      } catch {
        /* notifications are not available */
      }
      return outcome
    },
    now: () => Date.now(),
    onRunning: (taskId) => runningStore.setState({ taskId }),
  })
}

/** Starts the scheduler on desktop; safe to call more than once */
export async function initTaskScheduler() {
  if (platform.type !== 'desktop') return
  scheduler ??= build()
  ;(await scheduler).start()
  // the main process decides by them whether closing the window may only hide it
  const { watchTasks } = await import('@/hooks/useTasks')
  watching ??= watchTasks((tasks) => {
    void window.electronAPI.invoke('background:tasks', waitingTasks(tasks)).catch(() => {})
  })
}

/** "Run now" on the tasks page; false when another task is running */
export async function runTaskNow(id: string): Promise<boolean> {
  scheduler ??= build()
  return (await scheduler).runNow(id)
}
