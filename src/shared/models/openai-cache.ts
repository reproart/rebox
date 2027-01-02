import { TAIL_MARKER } from '../request-parts'
import { ApiError } from './errors'

/**
 * What OpenAI is told of its prompt cache. Since GPT-5.6 it is looked up only at the ends of messages and at marks set
 * in them, and written by itself at the end of the last message. There stands our tail (the date and the like, see
 * tail-context.ts), which is another one in the next request: so from turn to turn nothing was found. A mark in front of
 * the tail is found again, as the next request has one at the same place.
 * See: https://developers.openai.com/api/docs/guides/prompt-caching
 */

interface Part {
  type?: string
  text?: string
  prompt_cache_breakpoint?: { mode: 'explicit' }
}
interface Item {
  role?: string
  content?: string | Part[]
}

/** GPT-5.6 and later take marks; the earlier ones find the cache by themselves, at regular distances */
export function takesMarks(modelId: string): boolean {
  const v = /^gpt-(\d+)(?:\.(\d+))?/.exec(modelId)
  if (!v) return false
  return Number(v[1]) > 5 || (Number(v[1]) === 5 && Number(v[2] ?? 0) >= 6)
}

/** A text is called otherwise in each of the two APIs */
type TextType = 'input_text' | 'text'

const isTail = (p: Part) => !!p.text?.startsWith(TAIL_MARKER)

/** The item with a mark behind its last lasting text; itself when it has none */
function marked(item: Item, type: TextType): Item {
  const parts: Part[] = typeof item.content === 'string' ? [{ type, text: item.content }] : (item.content ?? [])
  const tail = parts.findIndex(isTail)
  const at = (tail === -1 ? parts.length : tail) - 1
  if (parts[at]?.type !== type) return item
  return {
    ...item,
    content: parts.map((p, i) => (i === at ? { ...p, prompt_cache_breakpoint: { mode: 'explicit' } } : p)),
  }
}

/**
 * The `input` of a request (`messages` in Chat Completions) with its marks: behind the system prompt, and in the last two messages of the user (that of
 * the turn before is where the cache is found, that of this turn is where it is written). With the mark that OpenAI sets
 * at the end by itself these are the four it takes; that one serves the steps of an answer.
 */
export function markedInput(input: unknown[], type: TextType = 'input_text'): unknown[] {
  const out = [...input] as Item[]
  const first = out.findIndex((x) => x.role !== 'system' && x.role !== 'developer')
  if (first > 0) out[first - 1] = marked(out[first - 1], type)
  let left = 2
  for (let i = out.length - 1; i >= 0 && left > 0; i--) {
    if (out[i].role !== 'user') continue
    out[i] = marked(out[i], type)
    left--
  }
  return out
}

/** Servers that refused the marks, by their address: an account goes another way than a key, and may know less */
const refusing = new Set<string>()

const refusedMarks = (status: number | undefined, body: string | undefined) =>
  status === 400 && /prompt_cache_breakpoint/.test(body ?? '')

/** Puts the marks into the requests of both APIs; where they are refused, they are left out from then on */
export function withCacheMarks(send: typeof globalThis.fetch, server: string): typeof globalThis.fetch {
  return async (url, init) => {
    if (refusing.has(server) || typeof init?.body !== 'string') return send(url, init)
    let body: string | undefined
    try {
      const json = JSON.parse(init.body) as { model?: string; input?: unknown; messages?: unknown }
      if (takesMarks(json.model ?? '')) {
        if (Array.isArray(json.input)) body = JSON.stringify({ ...json, input: markedInput(json.input) })
        else if (Array.isArray(json.messages))
          body = JSON.stringify({ ...json, messages: markedInput(json.messages, 'text') })
      }
    } catch {
      // not JSON: as it is
    }
    if (!body) return send(url, init)
    try {
      const response = await send(url, { ...init, body })
      if (response.status !== 400 || !refusedMarks(400, await response.clone().text())) return response
    } catch (e) {
      if (!(e instanceof ApiError) || !refusedMarks(e.statusCode, e.responseBody)) throw e
    }
    // refused as a whole, so nothing was answered or paid
    refusing.add(server)
    return send(url, init)
  }
}
