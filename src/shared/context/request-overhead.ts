import type { Message, Session } from '../types'
import { roughTokens } from './tool-history'

/**
 * What Rebox adds to every request besides the conversation: the standing part of the tail (the date, the rules, the
 * instructions of the tools; see model-calls/tail-context.ts) and the descriptions of the tools. It is in each request
 * once and never in the history, so it is counted once, however long the chat is.
 *
 * What the tail holds for one message only (finds in other chats and notes, how to answer a Telegram message, the
 * results of a search for a model without tools) is not part of it: the next request does not have it.
 *
 * It is known only when a request is built, so the answer keeps the number, and the counter and the automatic
 * compaction read it from the newest one.
 */
export function estimateRequestOverhead(standingTail: string, tools: unknown[]): number {
  let descriptions = ''
  try {
    descriptions = tools.length > 0 ? JSON.stringify(tools) : ''
  } catch {
    // a description that cannot be written as JSON is not counted
  }
  return roughTokens(standingTail) + roughTokens(descriptions)
}

const newest = (messages: Message[]) => {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].requestOverhead !== undefined) return messages[i].requestOverhead
  }
  return undefined
}

/** The overhead of the chat's last request; a chapter without an answer yet takes that of the chapter before it */
export function requestOverheadOf(session: Pick<Session, 'messages' | 'threads'> | null | undefined): number {
  if (!session) return 0
  const own = newest(session.messages)
  if (own !== undefined) return own
  const threads = session.threads ?? []
  return threads.length > 0 ? (newest(threads[threads.length - 1].messages) ?? 0) : 0
}
