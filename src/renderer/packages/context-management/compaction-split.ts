import type { Message } from '@shared/types'

/**
 * Where a compaction cuts. The messages before the cut are summarized; the last few exchanges
 * (a request and its answer) after it stay in the context word for word, so that the style of the
 * conversation survives and "do the same for the second point" still has its referent.
 */

export const DEFAULT_KEEP_EXCHANGES = 2
export const MAX_KEEP_EXCHANGES = 5
/** The kept exchanges take at most this share of the context window, and never more than the cap */
export const KEEP_WINDOW_SHARE = 0.15
export const KEEP_TOKEN_CAP = 8000
const UNKNOWN_WINDOW = 60_000

export interface CompactionSplit {
  /** Index in `messages` of the last message that is summarized */
  boundaryIndex: number
  /** Index of the first kept message, or -1 when nothing is kept (everything is summarized) */
  tailStart: number
}

const isTurnStart = (m: Message) => m.role === 'user' && !m.isSummary && !m.generating && !m.error && !m.errorCode

const isContent = (m: Message) => m.role !== 'system' && !m.isSummary

export function keepBudgetTokens(contextWindow: number | undefined): number {
  return Math.min(KEEP_TOKEN_CAP, Math.floor((contextWindow ?? UNKNOWN_WINDOW) * KEEP_WINDOW_SHARE))
}

/**
 * Chooses the cut: the largest number of exchanges up to `keepExchanges` that fits the token budget
 * and still leaves something to summarize. With none it cuts after the last message (the former behavior).
 *
 * @param messages the whole chat, in order
 * @param inContext ids of the messages the model currently gets (after an earlier compaction, within the message limit)
 */
export function splitForCompaction(
  messages: Message[],
  inContext: Set<string>,
  keepExchanges: number,
  budgetTokens: number,
  estimate: (messages: Message[]) => number
): CompactionSplit {
  const turnStarts: number[] = []
  messages.forEach((m, i) => {
    if (isTurnStart(m) && inContext.has(m.id)) turnStarts.push(i)
  })

  const wanted = Math.max(0, Math.min(Math.floor(keepExchanges), MAX_KEEP_EXCHANGES, turnStarts.length))
  for (let k = wanted; k >= 1; k--) {
    const start = turnStarts[turnStarts.length - k]
    const head = messages.slice(0, start)
    if (!head.some((m) => inContext.has(m.id) && isContent(m))) continue
    const tail = messages.slice(start).filter((m) => inContext.has(m.id) && !m.isSummary)
    if (estimate(tail) > budgetTokens) continue
    for (let i = start - 1; i >= 0; i--) {
      if (!messages[i].isSummary) return { boundaryIndex: i, tailStart: start }
    }
  }

  for (let i = messages.length - 1; i >= 0; i--) {
    if (!messages[i].isSummary) return { boundaryIndex: i, tailStart: -1 }
  }
  return { boundaryIndex: -1, tailStart: -1 }
}

/**
 * The last `keepExchanges` exchanges of a chat (a request and its answer, with what the answer did), as many as
 * fit the token budget, or none. System messages and summaries are not part of them. Used to carry the end of one
 * chapter into the next, so that the tone of the conversation does not change at once.
 */
export function lastExchanges(
  messages: Message[],
  keepExchanges: number,
  budgetTokens: number,
  estimate: (messages: Message[]) => number
): Message[] {
  const content = messages.filter(isContent)
  const turnStarts: number[] = []
  content.forEach((m, i) => {
    if (isTurnStart(m)) turnStarts.push(i)
  })
  const wanted = Math.max(0, Math.min(Math.floor(keepExchanges), MAX_KEEP_EXCHANGES, turnStarts.length))
  for (let k = wanted; k >= 1; k--) {
    const tail = content
      .slice(turnStarts[turnStarts.length - k])
      .filter((m) => !m.generating && !m.error && !m.errorCode)
    if (tail.length > 0 && estimate(tail) <= budgetTokens) return tail
  }
  return []
}
