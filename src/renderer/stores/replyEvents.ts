import type { Message } from '@shared/types'

// Rebox: tells whoever listens (the Telegram bridge) that the answer to a message is finished,
// failed or was stopped, without the generation code knowing about them.

export interface ReplyDone {
  sessionId: string
  /** the message that was answered; undefined when the generation failed before it was found */
  userMessage?: Message
  /** the assistant message as it ended */
  message: Message
  status: 'done' | 'error' | 'aborted'
}

type Listener = (reply: ReplyDone) => void
const listeners = new Set<Listener>()

export function onReplyDone(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function notifyReplyDone(reply: ReplyDone) {
  for (const listener of listeners) {
    try {
      listener(reply)
    } catch (err) {
      console.error('reply listener failed', err)
    }
  }
}
