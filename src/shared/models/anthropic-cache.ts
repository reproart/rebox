import type { ModelMessage } from 'ai'
import { TAIL_MARKER } from '../request-parts'

/**
 * Where Claude is told to keep its prompt cache. It reads only up to a place where an earlier request left a mark, so a
 * mark belongs to what the next request will have unchanged:
 * 1. the system prompt (and with it the tools, which stand before it);
 * 2. the user message before the last, the mark of the previous turn;
 * 3. the last user message, in front of the tail: the tail (the date and the like, see tail-context.ts) lives for one
 *    request, and what is kept with it is never read again;
 * 4. in the steps of an answer, the last result of a tool (markLastMessage).
 * That makes the four marks a request may have.
 *
 * Works with both direct Anthropic API and AWS Bedrock.
 * See: https://platform.claude.com/docs/en/build-with-claude/prompt-caching
 */

/** An hour costs 2 times the input to write, five minutes 1.25 times; a person often thinks longer than five minutes */
export type CacheLife = '1h'

const mark = (life?: CacheLife) => ({ cacheControl: { type: 'ephemeral', ...(life ? { ttl: life } : {}) } })

function marked<T extends { providerOptions?: ModelMessage['providerOptions'] }>(x: T, life?: CacheLife): T {
  return {
    ...x,
    providerOptions: {
      ...x.providerOptions,
      anthropic: { ...(x.providerOptions?.anthropic as Record<string, unknown> | undefined), ...mark(life) },
    },
  } as T
}

const isTail = (part: unknown) => {
  const p = part as { type?: string; text?: string }
  return p.type === 'text' && !!p.text?.startsWith(TAIL_MARKER)
}

/** A user message with the mark behind its last lasting part; undefined when it is nothing but the tail */
function markedUser(message: ModelMessage, life?: CacheLife): ModelMessage | undefined {
  if (message.role !== 'user' || typeof message.content === 'string') return marked(message, life)
  const tail = message.content.findIndex(isTail)
  if (tail === -1) return marked(message, life)
  if (tail === 0) return undefined
  return { ...message, content: message.content.map((part, i) => (i === tail - 1 ? marked(part, life) : part)) }
}

export function addAnthropicCacheControl(messages: ModelMessage[], life?: CacheLife): ModelMessage[] {
  const result = [...messages]
  // the system messages stand at the beginning
  const first = result.findIndex((m) => m.role !== 'system')
  const systems = first === -1 ? result.length : first
  if (systems > 0) result[systems - 1] = marked(result[systems - 1], life)

  let left = 2
  for (let i = result.length - 1; i >= systems && left > 0; i--) {
    if (result[i].role !== 'user') continue
    const withMark = markedUser(result[i], life)
    if (!withMark) continue
    result[i] = withMark
    left--
  }
  return result
}

/** In the steps of an answer: what the tools have given is read again by every further step */
export function markLastMessage(messages: ModelMessage[]): ModelMessage[] {
  const last = messages.at(-1)
  return last ? [...messages.slice(0, -1), marked(last)] : messages
}
