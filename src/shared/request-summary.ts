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
  onDemand?: boolean
  webSearch: boolean
  tokens: {
    /** the text of the messages, attachments included */
    text: number
    /** the rules and the descriptions of the tools */
    standing: number
    /** what was added for this message only */
    once: number
    /** all that stands at the end for one turn: the rules, the date, what is for this message only */
    tail?: number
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
    ...(input.onDemand ? { onDemand: true } : {}),
    webSearch: input.webSearch,
    tokens: {
      conversation: input.tokens.text + estimateToolCallTokens(input.context, input.toolHistory.toolResults),
      standing: input.tokens.standing,
      once: input.tokens.once,
      ...(input.tokens.tail !== undefined ? { tail: input.tokens.tail } : {}),
    },
  }
}
