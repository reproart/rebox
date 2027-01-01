import { roughTokens } from './context/tool-history'

/**
 * A request by where its parts stand, for "What the model saw". The place decides how long a part lives and what it
 * costs: a provider keeps the beginning of a request in its cache as far as it is the same as the last time, so
 * nothing that changes from turn to turn may stand there. What does change (the date, the rules for the tools that are on,
 * what was found for the message) goes at the very end, for one turn, and is never saved (see tail-context.ts).
 */

/** What the block at the end begins with: it sets the block apart from the user's text and from the documents before it */
export const TAIL_MARKER =
  "\n\n---\n[Rebox context for this request: follow it, but it is not part of the user's message.]\n\n"

export type RequestPlace = 'start' | 'history' | 'message' | 'tail'

export interface RequestPart {
  place: RequestPlace
  /** tools, or the role of the message */
  kind: string
  text: string
  /** an estimate */
  tokens: number
  /** how many tools, or messages */
  count: number
}

const DATA_MAX = 200

/** One part of a message as text: pictures and sounds are named, not shown */
function partText(part: unknown): string {
  if (typeof part === 'string') return part
  const p = part as Record<string, unknown>
  if (p.type === 'text' || p.type === 'reasoning') return String(p.text ?? '')
  if (p.type === 'image' || p.type === 'file') return `[${p.type}: ${String(p.mediaType ?? 'data')}]`
  if (p.type === 'tool-call') return `→ ${String(p.toolName)}(${json(p.input)})`
  if (p.type === 'tool-result') {
    const output = p.output as { type?: string; value?: unknown } | undefined
    if (output?.type === 'content' && Array.isArray(output.value)) return `← ${output.value.map(partText).join('\n')}`
    return `← ${typeof output?.value === 'string' ? output.value : json(output?.value)}`
  }
  return json(part)
}

function json(value: unknown): string {
  try {
    return (
      JSON.stringify(
        value,
        (_, v) => (typeof v === 'string' && v.startsWith('data:') ? `${v.slice(0, DATA_MAX)}…` : v),
        1
      ) ?? ''
    )
  } catch {
    return String(value)
  }
}

interface SentMessage {
  role: string
  content: unknown
}

const textOf = (m: SentMessage) => (Array.isArray(m.content) ? m.content.map(partText).join('\n') : partText(m.content))

const titled = (list: SentMessage[]) => list.map((m) => `===== ${m.role} =====\n${textOf(m)}`).join('\n\n')

/** As the chat counts them: an answer with its tool calls and their results is one message */
const turns = (list: SentMessage[]) => {
  const spoken = list.filter((m) => m.role !== 'tool')
  return spoken.filter((m, i) => m.role !== 'assistant' || spoken[i - 1]?.role !== 'assistant').length
}

/** In the order in which a provider reads it: the tools stand in front of all messages */
export function requestParts(request: {
  messages: SentMessage[]
  tools: { name: string; description?: string }[]
}): RequestPart[] {
  const { messages, tools } = request
  const parts: RequestPart[] = []
  const add = (place: RequestPlace, kind: string, text: string, count: number, counted = text) => {
    if (text.trim()) parts.push({ place, kind, text: text.trim(), tokens: roughTokens(counted), count })
  }
  // the parameters of the tools are counted, and not shown
  add(
    'start',
    'tools',
    tools.map((t) => `- ${t.name}${t.description ? `: ${t.description}` : ''}`).join('\n'),
    tools.length,
    JSON.stringify(tools)
  )
  const from = messages.findIndex((m) => m.role !== 'system')
  const system = from === -1 ? messages : messages.slice(0, from)
  add('start', 'system', system.map(textOf).join('\n\n'), system.length)

  const last = messages.findLastIndex((m) => m.role === 'user')
  const history = messages.slice(system.length, Math.max(last, system.length))
  add('history', 'messages', titled(history), turns(history))
  if (last < system.length) return parts

  const newest = textOf(messages[last])
  const at = newest.lastIndexOf(TAIL_MARKER.trim())
  add('message', 'user', at === -1 ? newest : newest.slice(0, at), 1)
  // an answer that is carried on: its steps so far
  const after = messages.slice(last + 1)
  if (at !== -1) add('tail', 'user', newest.slice(at).replace(/^---\n/, ''), 1)
  add('message', 'steps', titled(after), after.length)
  return parts
}
