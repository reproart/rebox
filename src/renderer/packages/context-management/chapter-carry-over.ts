import type { Message, Session } from '@shared/types'
import { lastExchanges } from './compaction-split'

/**
 * A new chapter (see "New Chapter") starts the model's context afresh, but not from nothing: the last
 * exchanges of the chapter before it go into the context word for word, as they do after a compaction. Without
 * them the tone of the conversation, and what "this" refers to, would change at once. The number of exchanges
 * and their share of the window are the compaction's (Settings → Chat Settings → Latest exchanges kept word for
 * word); 0 turns it off.
 *
 * Nothing is copied into the chat: the exchanges are taken from the earlier chapter when a request is made.
 */

/** When a chapter began: the time of its first message that has one */
function startOf(messages: Message[]): number | undefined {
  return messages.find((m) => m.role !== 'system' && m.timestamp !== undefined)?.timestamp
}

/**
 * The chapter that came before `chapter` in time: the one that began last among those that began before it
 * (the order of the list says nothing: Switch makes the current chapter an old one and the other way round).
 */
export function previousChapter(session: Pick<Session, 'threads' | 'messages'>, chapter: Message[]): Message[] | null {
  // a chapter with nothing in it yet (just started) comes after all the others
  const isEmpty = !chapter.some((m) => m.role !== 'system')
  const start = startOf(chapter) ?? (isEmpty ? Number.POSITIVE_INFINITY : undefined)
  if (start === undefined) return null
  const firstId = chapter.find((m) => m.role !== 'system')?.id
  let best: { messages: Message[]; start: number } | null = null
  for (const candidate of [...(session.threads ?? []).map((t) => t.messages), session.messages]) {
    if (!candidate || candidate === chapter) continue
    if (firstId !== undefined && candidate.find((m) => m.role !== 'system')?.id === firstId) continue
    const s = startOf(candidate)
    if (s === undefined || s >= start) continue
    if (!best || s > best.start) best = { messages: candidate, start: s }
  }
  return best?.messages ?? null
}

/** The exchanges to carry into `chapter`, from the chapter before it ([] when there is none, or the setting is 0) */
export function chapterCarryOver(
  session: Pick<Session, 'threads' | 'messages'>,
  chapter: Message[],
  keepExchanges: number,
  budgetTokens: number,
  estimate: (messages: Message[]) => number
): Message[] {
  if (keepExchanges <= 0) return []
  const previous = previousChapter(session, chapter)
  return previous ? lastExchanges(previous, keepExchanges, budgetTokens, estimate) : []
}

/** The chapter's messages with the carried exchanges after its system message(s), before everything else */
export function withCarryOver(chapterMessages: Message[], carried: Message[]): Message[] {
  if (carried.length === 0) return chapterMessages
  let at = 0
  while (at < chapterMessages.length && chapterMessages[at].role === 'system') at++
  return [...chapterMessages.slice(0, at), ...carried, ...chapterMessages.slice(at)]
}
