import { type CopilotDetail, createMessage, type Message } from '@shared/types'
import { type ScheduledTask, TASK_TIMEOUT_MS, type TaskRun, taskHeader } from '@shared/tasks'
import type { ReplyDone } from '@/stores/replyEvents'
import { replyText } from '../telegram/bridge'

/**
 * Runs one scheduled task: a new chat with the task's prompt as the first message (answered the way of the task's
 * copilot, when it has one), without Shell and without changing files, because nobody is there to confirm. The answer
 * goes to Telegram when the task asks for it. Everything outside comes in through `RunnerDeps`, so tests need no window.
 */

export interface RunnerDeps {
  now(): number
  /** a new chat that the window does not switch to; resolves with its id */
  createChat(name: string): Promise<string>
  /**
   * Gets the chat of a task ready: 'missing' when it is gone, 'busy' while an answer is being given in it, otherwise
   * (after a new chapter was started, when asked, so that the earlier runs are not read) 'ready'.
   */
  prepareChat(sessionId: string, freshChapter: boolean): Promise<'missing' | 'busy' | 'ready'>
  getCopilot(id: string): Promise<CopilotDetail | undefined>
  makeCopilotCall(copilot: CopilotDetail): NonNullable<Message['copilotCall']>
  submit(sessionId: string, message: Message): Promise<void>
  /** listens for the end of the answers; returns how to stop listening */
  onReplyDone(listener: (reply: ReplyDone) => void): () => void
  /** stops the generation of a chat */
  abort(sessionId: string): Promise<void>
  /** the instructions for answers read in Telegram */
  telegramState(): Promise<{ answerPrompt: string }>
  /** sends text to the linked Telegram account; false when it cannot be sent */
  notifyTelegram(text: string): Promise<boolean>
  /** puts the tag #telegram on the chat of a task and on the result that was sent (see packages/telegram/mark.ts) */
  markTelegram?(sessionId: string, messageId: string): Promise<void>
  formatDate(at: number): string
  timeoutMs?: number
}

export type RunOutcome = Omit<TaskRun, 'late'>

/** What a run came to; 'busy': the chat of the task was in use, nothing was done, the next check tries again */
export type RunResult = RunOutcome | 'busy'

export function createTaskRunner(deps: RunnerDeps) {
  return async function runTask(task: ScheduledTask, ctx: { late: boolean }): Promise<RunResult> {
    const startedAt = deps.now()
    const finish = async (
      status: TaskRun['status'],
      text: string,
      sessionId?: string,
      error?: string,
      /** the answer that is sent */
      messageId?: string
    ): Promise<RunOutcome> => {
      let telegram: TaskRun['telegram']
      if (task.telegram) {
        const sent = await deps.notifyTelegram(`${taskHeader(task, ctx.late)}\n\n${text}`).catch(() => false)
        telegram = sent ? 'sent' : 'not-sent'
        if (sent && sessionId && messageId) await deps.markTelegram?.(sessionId, messageId).catch(() => undefined)
      }
      return {
        at: startedAt,
        status,
        ...(sessionId ? { sessionId } : {}),
        ...(error ? { error } : {}),
        ...(telegram ? { telegram } : {}),
      }
    }

    let sessionId: string | undefined
    try {
      const state = task.telegram ? await deps.telegramState() : undefined
      let chat: string
      if (task.chatId) {
        const ready = await deps.prepareChat(task.chatId, task.freshChapter !== false)
        if (ready === 'busy') return 'busy'
        if (ready === 'missing') {
          const error = 'The chat of this task no longer exists. Choose another one in the task.'
          return finish('error', `⚠️ ${error}`, undefined, error)
        }
        chat = task.chatId
      } else {
        chat = await deps.createChat(`${task.name} — ${deps.formatDate(startedAt)} #task`)
      }
      sessionId = chat
      const message = createMessage('user', task.prompt)
      message.scheduled = {
        taskId: task.id,
        taskName: task.name,
        restricted: true,
        ...(state?.answerPrompt ? { prompt: state.answerPrompt } : {}),
      }
      if (task.copilotId) {
        const copilot = await deps.getCopilot(task.copilotId)
        if (copilot) message.copilotCall = deps.makeCopilotCall(copilot)
      }

      const reply = await new Promise<ReplyDone | 'timeout'>((resolve, reject) => {
        const stop = deps.onReplyDone((r) => {
          if (r.sessionId !== chat || (r.userMessage && r.userMessage.id !== message.id)) return
          clearTimeout(timer)
          stop()
          resolve(r)
        })
        const timer = setTimeout(() => {
          stop()
          resolve('timeout')
        }, deps.timeoutMs ?? TASK_TIMEOUT_MS)
        deps.submit(chat, message).catch((err) => {
          clearTimeout(timer)
          stop()
          reject(err)
        })
      })

      if (reply === 'timeout') {
        await deps.abort(chat).catch(() => undefined)
        const error = 'The task took too long and was stopped.'
        return finish('error', `⚠️ ${error}`, chat, error)
      }
      const text = replyText(reply)
      if (reply.status === 'done' && !reply.message.error && !reply.message.errorCode) {
        return finish('done', text, chat, undefined, reply.message.id)
      }
      return finish('error', text, chat, text.replace(/^⚠️\s*/, '').slice(0, 500), reply.message.id)
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      return finish('error', `⚠️ ${error}`, sessionId, error.slice(0, 500))
    }
  }
}
