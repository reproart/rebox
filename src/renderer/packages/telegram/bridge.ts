import { withSourceList } from '@shared/sources'
import type { TelegramIncoming, TelegramReply, TelegramStatus } from '@shared/telegram'
import { createMessage, type Message } from '@shared/types'
import { getMessageText } from '@shared/utils/message'
import type { ReplyDone } from '@/stores/replyEvents'

/**
 * The renderer's half of the Telegram connector (the main process polls Telegram, see src/main/telegram).
 * A message from the linked account is put into its chat as if typed, one at a time (the next waits
 * for the answer), and when the answer is done it goes back. Messages typed on the computer are
 * mirrored only when the user chose so in the settings (the main process decides).
 */

export interface BridgeDeps {
  onIncoming(callback: (incoming: TelegramIncoming) => void): () => void
  onStatus(callback: (status: TelegramStatus) => void): () => void
  onReplyDone(callback: (reply: ReplyDone) => void): () => void
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  sessionExists(sessionId: string): Promise<boolean>
  isGenerating(sessionId: string): Promise<boolean>
  submit(sessionId: string, message: Message): Promise<void>
  /** puts the tag #telegram on the chat, and on the answer when there is one (see mark.ts) */
  mark?(sessionId: string, messageId?: string): Promise<void>
}

const clean = (text: string) => text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim()

export function replyText(reply: Pick<ReplyDone, 'message' | 'status'>): string {
  if (reply.status === 'aborted') return '⏹ The answer was stopped on the computer.'
  if (reply.status === 'error' || reply.message.error || reply.message.errorCode) {
    return `⚠️ ${reply.message.error || 'The answer failed.'}`
  }
  return (
    clean(withSourceList(getMessageText(reply.message, false, false), reply.message)) || '(The answer has no text.)'
  )
}

export function createTelegramBridge(deps: BridgeDeps) {
  let status: TelegramStatus | undefined
  const queue: TelegramIncoming[] = []
  /** chat → the message of ours that is being answered */
  const inFlight = new Map<string, string>()
  let draining = false
  const stops: (() => void)[] = []
  /** the linked chats already given the tag in this run */
  const marked = new Set<string>()

  const send = (reply: TelegramReply) => deps.invoke('telegram:reply', reply).catch(() => {})

  async function run(incoming: TelegramIncoming) {
    const { sessionId } = incoming
    if (!(await deps.sessionExists(sessionId))) {
      await send({
        sessionId,
        origin: 'telegram',
        text: '⚠️ The chat this bot is linked to no longer exists. Pick another one in Rebox: Settings → Telegram.',
      })
      return
    }
    const message = createMessage('user', incoming.text)
    message.telegram = { restricted: incoming.restricted, prompt: incoming.prompt }
    void deps.mark?.(sessionId)
    inFlight.set(sessionId, message.id)
    void deps.invoke('telegram:busy', sessionId, true).catch(() => {})
    try {
      await deps.submit(sessionId, message)
    } catch (err) {
      inFlight.delete(sessionId)
      void deps.invoke('telegram:busy', sessionId, false).catch(() => {})
      await send({
        sessionId,
        origin: 'telegram',
        text: `⚠️ ${err instanceof Error ? err.message : String(err)}`,
      })
    }
  }

  async function drain() {
    if (draining) return
    draining = true
    try {
      while (queue.length) {
        const next = queue[0]
        if (inFlight.has(next.sessionId) || (await deps.isGenerating(next.sessionId))) break
        queue.shift()
        await run(next)
      }
    } finally {
      draining = false
    }
  }

  function handleReply(reply: ReplyDone) {
    const flight = inFlight.get(reply.sessionId)
    const fromTelegram = flight !== undefined && (!reply.userMessage || reply.userMessage.id === flight)
    if (fromTelegram) {
      inFlight.delete(reply.sessionId)
      void deps.invoke('telegram:busy', reply.sessionId, false).catch(() => {})
    } else if (
      reply.status === 'aborted' ||
      !status?.mirrorAll ||
      status.sessionId !== reply.sessionId ||
      status.state !== 'connected'
    ) {
      return
    }
    void send({
      sessionId: reply.sessionId,
      origin: fromTelegram ? 'telegram' : 'local',
      text: replyText(reply),
    }).then((sent) => {
      // the answer that went to Telegram carries the tag
      if (sent === true) void deps.mark?.(reply.sessionId, reply.message.id)
    })
    if (fromTelegram) void drain()
  }

  return {
    async start() {
      stops.push(
        deps.onStatus((s) => {
          status = s
          // the chat the bot is linked to is the Telegram chat, with the tag #telegram, also before the first message
          if (s.state === 'connected' && s.sessionId && !marked.has(s.sessionId)) {
            marked.add(s.sessionId)
            void deps.mark?.(s.sessionId)
          }
        }),
        deps.onIncoming((incoming) => {
          queue.push(incoming)
          void drain()
        }),
        deps.onReplyDone(handleReply)
      )
      status = (await deps.invoke('telegram:ready').catch(() => undefined)) as TelegramStatus | undefined
    },
    stop() {
      for (const stop of stops.splice(0)) stop()
    },
    /** for tests */
    drain,
    get queued() {
      return queue.length
    },
  }
}
