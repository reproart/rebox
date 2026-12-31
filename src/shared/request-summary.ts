import { estimateToolCallTokens, type ToolHistory, unfinishedReplyIndex, resultStandIn } from './context/tool-history'
import type { RecallMarkHit } from './recall'
import { isSecondPassPart } from './second-pass'
import type { Message, RequestSummary } from './types'

/**
 * "What the model saw": a few numbers and names about the request an answer was made from. They are kept with the
 * answer, so they are small and hold no text of files or messages; the request itself is kept in memory for the last
 * answers only (renderer/packages/request-snapshots.ts). What the model read afterwards, with its tools, is in the
 * steps of the answer.
 */

/** A longer attachment goes as its beginning to a model that can read on with a tool (see context/builder.ts) */
const WHOLE_FILE_LINES = 500
const NAMES_MAX = 20

export interface SummarizeRequestInput {
  /** the messages of the chapter before the answer */
  chapter: Message[]
  /** those that went to the model, after the context was built */
  context: Message[]
  toolHistory: ToolHistory
  /** the model can read the rest of a long file with a tool */
  readsFiles: boolean
  recall: RecallMarkHit[]
  toolCount: number
  /** the groups the tools are of (see tool-servers.ts) */
  servers?: string[]
  webSearch: boolean
  tokens: {
    /** the text of the messages, attachments included */
    text: number
    /** the rules and the descriptions of the tools */
    standing: number
    /** what was added for this message only */
    once: number
  }
}

const calls = (m: Message) =>
  (m.contentParts ?? []).flatMap((p) =>
    p.type === 'tool-call' && p.state !== 'call' && !isSecondPassPart(p) ? [p] : []
  )

export function summarizeRequest(input: SummarizeRequestInput): RequestSummary {
  const spoken = (list: Message[]) => list.filter((m) => m.role !== 'system' && !m.isSummary)
  const inChapter = new Map(input.chapter.map((m) => [m.id, m]))
  const sent = spoken(input.context)
  const sentIds = new Set(sent.map((m) => m.id))

  const files: RequestSummary['files'] = []
  for (const m of input.context) {
    for (const f of m.files ?? []) {
      const how =
        f.ragMode === 'session-retrieval'
          ? ('search' as const)
          : input.readsFiles && (f.lineCount ?? 0) > WHOLE_FILE_LINES
            ? ('beginning' as const)
            : ('whole' as const)
      files.push({ name: f.name, how })
    }
    for (const l of m.links ?? []) {
      files.push({
        name: l.title || l.url,
        how: input.readsFiles && (l.lineCount ?? 0) > WHOLE_FILE_LINES ? 'beginning' : 'whole',
      })
    }
  }

  // a result that went as a note or cut, and calls that did not go at all
  const omitLarge = input.toolHistory.toolResults === 'current-turn'
  const unfinished = omitLarge ? unfinishedReplyIndex(input.context) : -1
  let shortened = 0
  let left = 0
  input.context.forEach((m, index) => {
    const kept = calls(m)
    shortened += kept.filter((p) => resultStandIn(p, omitLarge && index !== unfinished) !== null).length
    const original = inChapter.get(m.id)
    if (original) left += calls(original).length - kept.length
  })

  return {
    messages: sent.length,
    // failed answers never go, and are not "left out": nothing was lost with them
    leftOut: spoken(input.chapter).filter((m) => !sentIds.has(m.id) && !m.error && !m.errorCode && !m.generating)
      .length,
    summarized: input.context.some((m) => m.isSummary) || undefined,
    carried: sent.filter((m) => !inChapter.has(m.id)).length || undefined,
    files: files.slice(0, NAMES_MAX),
    recall: input.recall.slice(0, NAMES_MAX),
    shortenedResults: shortened,
    leftOutCalls: left,
    tools: input.toolCount,
    ...(input.servers?.length ? { servers: input.servers } : {}),
    webSearch: input.webSearch,
    tokens: {
      conversation: input.tokens.text + estimateToolCallTokens(input.context, input.toolHistory.toolResults),
      standing: input.tokens.standing,
      once: input.tokens.once,
    },
  }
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

/** The request as a person can read it: the messages in order, then the long list of the tools (sent in front of them) */
export function requestAsText(request: {
  messages: { role: string; content: unknown }[]
  tools: { name: string; description?: string }[]
}): string {
  const tools = request.tools.map((t) => `- ${t.name}${t.description ? `: ${t.description}` : ''}`).join('\n')
  const messages = request.messages.map((m) => {
    const text = Array.isArray(m.content) ? m.content.map(partText).join('\n') : partText(m.content)
    return `===== ${m.role} =====\n${text}`
  })
  return [...messages, ...(tools ? [`===== tools =====\n${tools}`] : [])].join('\n\n')
}
