import { isSecondPassPart } from '../second-pass'
import { hasMedia, resultWithNotes } from '../tool-media'
import { TOOL_HELP } from '../tools-on-demand'
import { stripToolResultUi } from '../tool-result-ui'
import type { Message, MessageContentParts, MessageToolCallPart } from '../types'

/**
 * What of the tool calls of earlier turns goes to the model. The chat keeps every call and its full result; a request
 * holds less, and by one rule, used by all who need to know it: the request itself (context/builder.ts,
 * model-calls/message-utils.ts), the token counter and the automatic compaction (which must count what is really sent).
 *
 * - A large result is replaced with a short note that names the call id, so that read_tool_result can bring it back.
 * - The call stays with that note for as long as the message is in the context. If it went, the id would go with it,
 *   and nothing could read the result again; a loaded skill or a document's map would be forgotten in the same way.
 * - Only the calls with long arguments (a whole file that was written) go after the last rounds. Their arguments are
 *   not shortened instead: a model copies the form of its own earlier calls, a note in place of a file's text too.
 */

/** Results up to this size stay in history verbatim: cheap, and often useful later (listings, short answers). */
export const EPHEMERAL_RESULT_KEEP_CHARS = 1500

/** A call older than the last rounds stays when its arguments are at most this long */
export const OLD_CALL_KEEP_ARGS_CHARS = 1500

/** A result longer than this is cut, in the turn it is produced and in the later ones that show it whole */
export const IN_TURN_MAX_CHARS = 40_000
const HEAD_CHARS = 8_000
const TAIL_CHARS = 16_000

/** Tools whose results are already condensed or are themselves reads of stored text */
export const NOT_CUT_TOOLS = new Set([
  'delegate_task',
  'ask_expert',
  'read_tool_result',
  'read_chat_history',
  'load_skill',
  TOOL_HELP,
])

/**
 * An agent's report and an expert's answer are already condensed, so they stay in later turns.
 * A loaded skill stays too: it is the instructions the model works by, and is short (see shared/skills.ts), and so
 * do the parameters of tools (see shared/tools-on-demand.ts), which are read once for the whole chat, and so
 * does a document map (see shared/doc-maps.ts): notes that are the memory of a long read, kept short on purpose.
 */
const CONDENSED_RESULT_TOOLS = new Set(['delegate_task', 'ask_expert', 'load_skill', 'doc_map_read', TOOL_HELP])

/** Large results of earlier turns: 'current-turn' replaces them with a note, 'all' sends them */
export type ToolResultsMode = 'all' | 'current-turn'

/** Which tool calls older than the last rounds stay in the context; without it none do */
export interface OldToolCalls {
  /** 'short': those with short arguments, and every condensed one; 'all': every one */
  keep: 'short' | 'all'
  /**
   * The provider the request goes to: a message another provider answered keeps its calls for the last rounds only.
   * Not every provider takes the call ids of another one (Mistral refuses them).
   */
  provider?: string
}

export interface ToolHistory {
  toolResults: ToolResultsMode
  /** The last rounds, whose tool calls all go to the model */
  keepToolCallRounds: number
  oldToolCalls?: OldToolCalls
}

const KEEP_TOOL_CALL_ROUNDS = 2

/** The rule for a request, from the setting "Keep tool results only for the current turn" */
export function toolHistoryFor(options: {
  toolResultsInHistory?: string
  provider?: string
  /**
   * A model without tools gets no calls at all. What was found for it (web search, knowledge base) went into the
   * newest message of that one request; the chat keeps it as a call, which such a model must not be given back: it
   * did not make it, some providers refuse calls in a request that offers no tools, and it has no read_tool_result.
   */
  modelUsesTools?: boolean
}): ToolHistory {
  const always = options.toolResultsInHistory === 'always'
  const toolResults = always ? 'all' : 'current-turn'
  if (options.modelUsesTools === false) return { toolResults, keepToolCallRounds: 0 }
  return {
    toolResults,
    keepToolCallRounds: KEEP_TOOL_CALL_ROUNDS,
    oldToolCalls: { keep: always ? 'all' : 'short', provider: options.provider },
  }
}

export function serializedLength(value: unknown): number {
  if (value == null) return 0
  if (typeof value === 'string') return value.length
  try {
    return JSON.stringify(value).length
  } catch {
    return 0
  }
}

/**
 * Removes the tool calls of messages older than `keepRounds` rounds (a round is a user message and its answer), except
 * those that `old` keeps. The messages given are not changed.
 */
export function cleanToolCalls(messages: Message[], keepRounds = 2, old?: OldToolCalls): Message[] {
  if (messages.length === 0 || keepRounds < 0) {
    return messages.map((m) => ({ ...m }))
  }
  const boundary = findRoundBoundaryIndex(messages, keepRounds)
  return messages.map((message, index) => (index >= boundary ? { ...message } : withoutOldToolCalls(message, old)))
}

function findRoundBoundaryIndex(messages: Message[], keepRounds: number): number {
  if (keepRounds === 0) {
    return messages.length
  }

  let roundCount = 0
  let inRound = false

  for (let i = messages.length - 1; i >= 0; i--) {
    const role = messages[i].role

    if (role === 'assistant') {
      inRound = true
    } else if (role === 'user' && inRound) {
      roundCount++
      inRound = false

      if (roundCount >= keepRounds) {
        return i
      }
    }
  }

  return 0
}

function withoutOldToolCalls(message: Message, old?: OldToolCalls): Message {
  if (!message.contentParts || message.contentParts.length === 0) {
    return { ...message }
  }
  const sameProvider = old !== undefined && message.aiProvider === old.provider
  const contentParts: MessageContentParts = message.contentParts.filter(
    (part) => part.type !== 'tool-call' || (sameProvider && staysInHistory(part, old.keep))
  )
  return { ...message, contentParts }
}

function staysInHistory(part: MessageToolCallPart, keep: OldToolCalls['keep']): boolean {
  if (keep === 'all' || CONDENSED_RESULT_TOOLS.has(part.toolName)) return true
  return serializedLength(part.args) <= OLD_CALL_KEEP_ARGS_CHARS
}

/**
 * Stub for a large tool result from an earlier turn. The model keeps its own answer
 * (where it stated what mattered) and can call the tool again if needed.
 */
export function omittedToolResultNote(toolName: string, chars: number, toolCallId?: string): string {
  const how = toolCallId
    ? `Read it with read_tool_result(id: "${toolCallId}") if you need it.`
    : 'Call the tool again if you need it.'
  return `[Result of ${toolName} from an earlier turn omitted to save context (${chars} chars). ${how}]`
}

/** A text in a field of a result from this length on is written as it is, and not as a JSON string */
const LONG_FIELD_CHARS = 1000

/**
 * A result as text that can be cut, read by lines and searched. In JSON a whole page is one line with `\n` in it: cut at
 * line breaks nothing of it was left, and a search showed how it begins. So a long text goes under the name of its
 * field with its own lines, after the short fields (how long the page is, where to go on), which a cut then keeps.
 */
export function readableResult(value: unknown): string {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const fields = Object.entries(value).filter(([, v]) => v !== undefined)
    const isLong = (v: unknown): v is string => typeof v === 'string' && v.length >= LONG_FIELD_CHARS
    if (fields.some(([, v]) => isLong(v))) {
      const short = fields.filter(([, v]) => !isLong(v)).map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
      const long = fields.filter(([, v]) => isLong(v)).map(([k, v]) => `${k}:\n${v}`)
      return [short.join('\n'), ...long].filter(Boolean).join('\n\n')
    }
  }
  return JSON.stringify(value, null, 2) ?? ''
}

/** The text the model would see for a tool result (MCP content parts joined) */
export function toolResultText(result: unknown): string {
  const value = stripToolResultUi(result)
  if (typeof value === 'string') return value
  const content = (value as { content?: unknown } | null)?.content
  if (Array.isArray(content) && content.every((c) => c && typeof c === 'object' && 'type' in c)) {
    const texts = content.filter((c) => c.type === 'text').map((c) => String(c.text ?? ''))
    if (texts.length === content.length) return texts.join('\n')
  }
  try {
    return readableResult(value)
  } catch {
    return String(value)
  }
}

/** A line longer than this is given in pieces */
export const MAX_LINE_CHARS = 2000
/** A piece ends behind a comma, a bracket or a space when one stands near its end */
const BREAK_WITHIN = 200

/**
 * The lines of a result as they are numbered, cut and read: a longer one in pieces, each of which is a line of its own.
 * Many servers answer with JSON on a single line, and a line was always given whole: two million characters at once.
 * `goesOn` says of a line that the next one is its next piece.
 */
export function readableLines(text: string): { lines: string[]; goesOn: boolean[] } {
  const lines: string[] = []
  const goesOn: boolean[] = []
  for (const line of text.split('\n')) {
    let at = 0
    while (line.length - at > MAX_LINE_CHARS) {
      let end = at + MAX_LINE_CHARS
      for (let i = end; i > end - BREAK_WITHIN; i--) {
        if (/[\s,;}\]]/.test(line[i - 1])) {
          end = i
          break
        }
      }
      // not between the two halves of one character (an emoji)
      if (/[\uD800-\uDBFF]/.test(line[end - 1])) end--
      lines.push(line.slice(at, end))
      goesOn.push(true)
      at = end
    }
    lines.push(line.slice(at))
    goesOn.push(false)
  }
  return { lines, goesOn }
}

/** Beginning and end of a long text, cut at line breaks, with how to read the rest */
export function cutLongText(whole: string, id: string): string {
  const text = readableLines(whole).lines.join('\n')
  const headEnd = Math.max(text.lastIndexOf('\n', HEAD_CHARS), 0) || HEAD_CHARS
  const tailStart = text.indexOf('\n', text.length - TAIL_CHARS) + 1 || text.length - TAIL_CHARS
  const lines = text.split('\n').length
  const firstHidden = text.slice(0, headEnd).split('\n').length + 1
  const lastHidden = lines - text.slice(tailStart).split('\n').length
  return `${text.slice(0, headEnd)}

[… lines ${firstHidden}–${lastHidden} of ${lines} (${whole.length} characters in all) are not shown. Read them with read_tool_result(id: "${id}", offset: ${firstHidden}) or search them with read_tool_result(id: "${id}", query: "…") …]

${text.slice(tailStart)}`
}

/**
 * The text that stands for a saved result in a later turn: the note about a large one, or a very large one cut as it
 * was in its own turn. Null: the result goes as it is.
 */
export function resultStandIn(part: MessageToolCallPart, omitLarge: boolean): string | null {
  const result = stripToolResultUi(part.result)
  // a picture or a sound in the result is judged as the note it becomes
  const media = part.state !== 'error' && hasMedia(result)
  const chars = serializedLength(media ? resultWithNotes(result) : result)
  if (omitLarge && chars > EPHEMERAL_RESULT_KEEP_CHARS && !CONDENSED_RESULT_TOOLS.has(part.toolName)) {
    return omittedToolResultNote(part.toolName, chars, part.toolCallId)
  }
  if (!media && chars > IN_TURN_MAX_CHARS && !NOT_CUT_TOOLS.has(part.toolName)) {
    const text = toolResultText(result)
    if (text.length > IN_TURN_MAX_CHARS) return cutLongText(text, part.toolCallId)
  }
  return null
}

/**
 * A reply that stopped on tool calls (step limit, user stopped it) has no answer that
 * captured its results yet — keep them, so "continue" can pick up where it left off.
 */
export function endedOnToolCalls(message: Message): boolean {
  if (message.role !== 'assistant') return false
  if (message.finishReason === 'tool-calls') return true
  const parts = (message.contentParts || []).filter((p) => p.type !== 'reasoning' && p.type !== 'info')
  const last = parts[parts.length - 1]
  return last?.type === 'tool-call'
}

/** The newest reply, when it stopped on tool calls: the one message whose large results are sent (-1: none) */
export function unfinishedReplyIndex(messages: Message[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant') return endedOnToolCalls(messages[i]) ? i : -1
  }
  return -1
}

/** True when a message holds a result that a later turn shows as a note or cut, so that it takes a tool to read it */
export function hasLongToolResults(messages: Message[]): boolean {
  return messages.some((m) =>
    (m.contentParts ?? []).some(
      (p) => p.type === 'tool-call' && p.state !== 'call' && !isSecondPassPart(p) && resultStandIn(p, true) !== null
    )
  )
}

/** About four characters of Latin text to a token, two of any other: close enough for JSON, code and prose */
export function roughTokens(text: string): number {
  let other = 0
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 127) other++
  return Math.ceil((text.length - other) / 4 + other / 2)
}

/** The parts of a saved chat do not change, so each is measured once */
const measured = new WeakMap<MessageToolCallPart, { omitted?: number; whole?: number }>()

function partTokens(part: MessageToolCallPart, omitLarge: boolean): number {
  const known = measured.get(part) ?? {}
  const key = omitLarge ? 'omitted' : 'whole'
  const before = known[key]
  if (before !== undefined) return before
  const result = stripToolResultUi(part.result)
  const shown = resultStandIn(part, omitLarge) ?? (hasMedia(result) ? resultWithNotes(result) : result)
  const text = (value: unknown) =>
    typeof value === 'string' ? value : value == null ? '' : (JSON.stringify(value) ?? '')
  let tokens = 0
  try {
    tokens = roughTokens(part.toolName) + roughTokens(text(part.args)) + roughTokens(text(shown))
  } catch {
    // a value that cannot be written as JSON is not sent either
  }
  measured.set(part, { ...known, [key]: tokens })
  return tokens
}

/**
 * About how many tokens the tool calls of these messages, and what is sent of their results, take in a request. The
 * messages are those of the context (after cleanToolCalls); their text is counted elsewhere.
 */
export function estimateToolCallTokens(messages: Message[], toolResults: ToolResultsMode): number {
  const unfinished = toolResults === 'current-turn' ? unfinishedReplyIndex(messages) : -1
  let total = 0
  messages.forEach((message, index) => {
    if (message.role !== 'assistant') return
    for (const part of message.contentParts ?? []) {
      if (part.type !== 'tool-call' || part.state === 'call' || isSecondPassPart(part)) continue
      total += partTokens(part, toolResults === 'current-turn' && index !== unfinished)
    }
  })
  return total
}
