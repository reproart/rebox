import type { Message } from '@shared/types'
import { cloneMessage } from '../../../shared/utils/message'

/**
 * Tail context: everything that changes between requests (date and time, tool
 * instructions, working rules) goes into ONE block at the END of the newest user message — never
 * into the system prompt or older history.
 *
 * Why: providers (and local servers like vLLM / llama.cpp) cache the prompt prefix,
 * and the cache is invalidated from the first changed token. Writing the date or the
 * web-search instructions into the system prompt made every date change or tool
 * toggle re-process the whole conversation. In the tail, only the last exchange is
 * recomputed. The same goes for the schema of the tools (their names, descriptions and parameters), which stands in
 * front of the messages: a text in it that varies with the chat (a number of messages, the count of knowledge bases, a
 * model's name) breaks the cache as well, so a tool's description is one static line and what varies is told here
 * (tests keep the descriptions of the memory and knowledge base tools static). The block is added to the request only; it is never saved to history,
 * so next turn the same message goes out clean and the block moves on to the new
 * newest message.
 *
 * Why at the end and not the start: next turn the message goes out without the block, and the cache holds up to the
 * first token that differs. With the block first, that was the first token of the message, so whatever the message
 * holds (an attached document, a long pasted text) was worked out twice before it became part of the cached prefix.
 * At the end, the message is a prefix of what it was, and the cache reaches through its whole text. The block is a
 * part of its own, after the user's words and the documents, and begins with a label that says it is Rebox's.
 */

/** What the block begins with: it sets the block apart from the user's text and from the documents before it */
export const TAIL_MARKER =
  "\n\n---\n[Rebox context for this request: follow it, but it is not part of the user's message.]\n\n"

/**
 * A large tool result is whole only in the turn that produced it; later it is a short note. What the model said
 * itself stays, so it is told to say aloud, while it reads, what it will need: this is its memory of a long text.
 */
export const EPHEMERAL_TOOL_RESULTS_NOTE = `## Reading long material
A large tool result is full only in the turn that produced it; later it is a short note (read_tool_result brings it back, but that costs time). Your own words stay, so think aloud as you read:
- after each part, write what you may need later: key facts, figures, names, short exact quotes, and where they are (page, section, offset);
- before the next part, say what is still missing;
- end with what matters for the user's likely next questions.
Summarize, do not paste the text back.`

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
  /** what was found in the user's other chats and notes for this message (see shared/recall.ts) */
  recall?: string
  /** tools the conversation had before and has not now (see shared/tool-servers.ts) */
  switchedOff?: string[]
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
  if (options.switchedOff?.length) {
    lines.push(
      `Not available any more, though earlier in this conversation they were: the tools of ${options.switchedOff.join(', ')}. Whatever was said or done before, do not call them and do not name them as available.`
    )
  }
  if (options.ephemeralToolResults) {
    lines.push(EPHEMERAL_TOOL_RESULTS_NOTE)
  }
  const recall = options.recall?.trim()
  if (recall) {
    lines.push(recall)
  }
  const notes = options.answerNotes?.trim()
  if (notes) {
    lines.push(`## How to answer this message\n${notes}`)
  }
  return lines.join('\n\n')
}

/**
 * Returns a copy of messages with `block` appended to the newest user message
 * (a text part of its own, after everything the message has). Messages before it are untouched,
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
  target.contentParts = [...(target.contentParts || []), { type: 'text', text: TAIL_MARKER + block }]
  out[lastUserIdx] = target
  return out
}
