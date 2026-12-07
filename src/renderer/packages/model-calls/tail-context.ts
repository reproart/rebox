import type { Message } from '@shared/types'
import dayjs from 'dayjs'
import { cloneMessage } from '../../../shared/utils/message'

/**
 * Tail context: everything that changes between requests (model name, date, tool
 * instructions) goes into ONE block at the start of the newest user message — never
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
  'Tool results are visible only in the turn they were produced; in later turns large results are replaced with a short note. ' +
  'So when a tool returns something you will need later, state the relevant facts in your answer. ' +
  'If you need an earlier result again, read it with read_tool_result (the note gives its id) or call the tool again.'

export function buildTailBlock(options: {
  modelId: string
  instructions?: string
  /** how to answer this particular message (e.g. the user's notes for messages from Telegram) */
  answerNotes?: string
  includeMetadata: boolean
  /** Tools are offered and their results are ephemeral: tell the model to state what it needs */
  ephemeralToolResults?: boolean
  now?: Date
}): string {
  const lines: string[] = []
  if (options.includeMetadata) {
    lines.push(`Current model: ${options.modelId}`)
    lines.push(`Current date: ${dayjs(options.now).format('YYYY-MM-DD')}`)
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
