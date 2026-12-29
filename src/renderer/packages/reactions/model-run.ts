import { REACTION_MODEL_TIMEOUT_MS, type ReactionModelResult, type ReactionModelRun } from '@shared/reactions'
import { type CopilotDetail, createMessage, type Message } from '@shared/types'
import type { ReplyDone } from '@/stores/replyEvents'

/**
 * The model's step of a reaction (see shared/reactions.ts), asked for by the main process: the reaction's prompt with
 * the event as data, in a new chat (or the reaction's chat), answered the way of its copilot. Like a scheduled task it
 * runs without Shell and without changing files; unless the reaction is trusted, also without the notes (the event may
 * come from anyone who can write to the topic). One run at a time, in the order asked.
 */

export interface ModelRunDeps {
  now(): number
  createChat(name: string): Promise<string>
  prepareChat(sessionId: string): Promise<'missing' | 'busy' | 'ready'>
  getCopilot(id: string): Promise<CopilotDetail | undefined>
  makeCopilotCall(copilot: CopilotDetail): NonNullable<Message['copilotCall']>
  submit(sessionId: string, message: Message): Promise<void>
  onReplyDone(listener: (reply: ReplyDone) => void): () => void
  abort(sessionId: string): Promise<void>
  /** the answer's text, as the post script reads it */
  answerText(message: Message): string
  formatDate(at: number): string
  timeoutMs?: number
}

export function createModelRun(deps: ModelRunDeps) {
  let chain: Promise<unknown> = Promise.resolve()

  async function runOne(req: ReactionModelRun): Promise<ReactionModelResult> {
    const { reaction } = req
    let chat: string
    if (reaction.chatId) {
      const ready = await deps.prepareChat(reaction.chatId)
      if (ready === 'missing') return { ok: false, error: 'the chat of this reaction no longer exists' }
      if (ready === 'busy') return { ok: false, error: 'the chat of this reaction is answering something else' }
      chat = reaction.chatId
    } else {
      chat = await deps.createChat(`⚡ ${reaction.name} — ${deps.formatDate(deps.now())} #reaction`)
    }
    const message = createMessage('user', req.message)
    message.scheduled = {
      taskId: reaction.id,
      taskName: `⚡ ${reaction.name}`,
      restricted: true,
      event: { trusted: reaction.trusted === true },
    }
    if (reaction.copilotId) {
      const copilot = await deps.getCopilot(reaction.copilotId)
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
      }, deps.timeoutMs ?? REACTION_MODEL_TIMEOUT_MS)
      deps.submit(chat, message).catch((err) => {
        clearTimeout(timer)
        stop()
        reject(err)
      })
    })
    if (reply === 'timeout') {
      await deps.abort(chat).catch(() => undefined)
      return { ok: false, error: 'the model took too long and was stopped', sessionId: chat }
    }
    if (reply.status !== 'done' || reply.message.error || reply.message.errorCode) {
      return {
        ok: false,
        error: reply.status === 'aborted' ? 'the answer was stopped' : reply.message.error || 'the answer failed',
        sessionId: chat,
      }
    }
    return { ok: true, answer: deps.answerText(reply.message), sessionId: chat }
  }

  /** Runs one request after the ones before it; never rejects */
  return function run(req: ReactionModelRun): Promise<ReactionModelResult> {
    const next = chain.then(() =>
      runOne(req).catch(
        (err): ReactionModelResult => ({ ok: false, error: err instanceof Error ? err.message : String(err) })
      )
    )
    chain = next
    return next
  }
}
