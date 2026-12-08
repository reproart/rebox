import type { Message } from '@shared/types'
import { cloneMessage } from '../../../shared/utils/message'

/**
 * Tail context: everything that changes between requests (date and time, tool
 * instructions, working rules) goes into ONE block at the start of the newest user message — never
 * into the system prompt or older history.
 *
 * Why: providers (and local servers like vLLM / llama.cpp) cache the prompt prefix,
 * and the cache is invalidated from the first changed token. Writing the date or the
 * web-search instructions into the system prompt made every date change or tool
 * toggle re-process the whole conversation. In the tail, only the last exchange is
 * recomputed. The block is added to the request only; it is never saved to history,
 * so next turn the same message goes out clean and the block moves on to the new
 * newest message.
 */

export const TAIL_SEPARATOR = '\n\n---\n\n'

export const EPHEMERAL_TOOL_RESULTS_NOTE =
  'Large tool results of earlier turns are replaced with a note: state in your answer the facts of a result that you will need later.'

/** "Tuesday, 2026-12-08 14:32 (Europe/Berlin)": what a model cannot know and often needs */
export function formatNow(now = new Date(), timeZone?: string): string {
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: zone }).format(now)
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const at = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${weekday}, ${at('year')}-${at('month')}-${at('day')} ${at('hour')}:${at('minute')} (${zone})`
}

export function buildTailBlock(options: {
  instructions?: string
  /** how to answer this particular message (e.g. the user's notes for messages from Telegram) */
  answerNotes?: string
  /** the current date and time (Settings → Chat → "Inject default metadata") */
  includeMetadata: boolean
  /** Tools with bulky results are offered and their results are ephemeral: tell the model to state what it needs */
  ephemeralToolResults?: boolean
  now?: Date
  timeZone?: string
}): string {
  const lines: string[] = []
  if (options.includeMetadata) {
    lines.push(`Current date and time: ${formatNow(options.now, options.timeZone)}`)
  }
  const instructions = options.instructions?.trim()
  if (instructions) {
    lines.push(instructions)
  }
  if (options.ephemeralToolResults) {
    lines.push(EPHEMERAL_TOOL_RESULTS_NOTE)
  }
  const notes = options.answerNotes?.trim()
  if (notes) {
    lines.push(`## How to answer this message\n${notes}`)
  }
  return lines.join('\n\n')
}

/**
 * Returns a copy of messages with `block` prepended to the newest user message
 * (text part first, images/other parts kept). Messages before it are untouched,
 * so the request prefix stays byte-identical between turns.
 * With no user message, the block becomes a trailing user message.
 */
export function injectTailContext(messages: Message[], block: string): Message[] {
  if (!block) return messages
  let lastUserIdx = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      lastUserIdx = i
      break
    }
  }
  if (lastUserIdx === -1) {
    return [
      ...messages,
      { id: `tail-context-${Date.now()}`, role: 'user', contentParts: [{ type: 'text', text: block }] },
    ]
  }
  const out = [...messages]
  const target = cloneMessage(messages[lastUserIdx]) // never mutate what the UI renders
  target.contentParts = [{ type: 'text', text: block + TAIL_SEPARATOR }, ...(target.contentParts || [])]
  out[lastUserIdx] = target
  return out
}
