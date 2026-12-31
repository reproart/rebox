import { isDrawing } from '@shared/pictures'
import type { MessageContentParts, MessageToolCallPart } from '@shared/types'

/**
 * How the parts of a reply are put together for the chat window: consecutive web searches become one
 * item, and a run of two or more steps (reasoning, tool calls, searches) between pieces of text
 * becomes one "activity group", shown as a single quiet line that opens into the steps.
 */

type Part = MessageContentParts[number]
export type WebSearchGroup = { type: 'web_search_group'; parts: MessageToolCallPart[] }
export type StepItem = WebSearchGroup | Part
export type ActivityGroup = { type: 'activity_group'; items: StepItem[] }
export type DisplayItem = ActivityGroup | StepItem

/** A drawn picture is what the user asked for, not a step on the way: it is not folded away */
const isStep = (p: Part) => p.type === 'reasoning' || (p.type === 'tool-call' && !isDrawing(p))
const isSearch = (p: Part): p is MessageToolCallPart => p.type === 'tool-call' && p.toolName === 'web_search'

/** Steps of one run, with consecutive searches merged */
function mergeSearches(run: Part[]): StepItem[] {
  const out: StepItem[] = []
  for (const part of run) {
    const last = out[out.length - 1]
    if (isSearch(part) && last && 'parts' in last && last.type === 'web_search_group') last.parts.push(part)
    else if (isSearch(part)) out.push({ type: 'web_search_group', parts: [part] })
    else out.push(part)
  }
  return out
}

export function groupContentParts(parts: MessageContentParts): DisplayItem[] {
  const out: DisplayItem[] = []
  let run: Part[] = []
  const flush = () => {
    if (run.length === 0) return
    const items = mergeSearches(run)
    // one step stands alone (consecutive searches already are one); two or more are a group
    if (items.length >= 2) out.push({ type: 'activity_group', items })
    else out.push(...items)
    run = []
  }
  for (const part of parts) {
    if (isStep(part)) run.push(part)
    else {
      flush()
      out.push(part)
    }
  }
  flush()
  return out
}

export interface ActivitySummary {
  searches: number
  pages: number
  tools: number
  failed: number
  thinkingMs: number
  /** any step still running */
  running: boolean
}

/** Counts for the line of a group */
export function summarizeActivity(items: StepItem[]): ActivitySummary {
  const summary: ActivitySummary = { searches: 0, pages: 0, tools: 0, failed: 0, thinkingMs: 0, running: false }
  const count = (part: MessageToolCallPart) => {
    if (part.state === 'error') summary.failed++
    if (part.state === 'call') summary.running = true
    if (part.toolName === 'web_search') summary.searches++
    else if (part.toolName === 'parse_link') summary.pages++
    else summary.tools++
  }
  for (const item of items) {
    if ('parts' in item) item.parts.forEach(count)
    else if (item.type === 'tool-call') count(item as MessageToolCallPart)
    else if (item.type === 'reasoning') summary.thinkingMs += item.duration ?? 0
  }
  return summary
}

/** The step a running group is on: the last one */
export function lastStep(items: StepItem[]): Part | undefined {
  const last = items[items.length - 1]
  if (!last) return undefined
  if ('parts' in last) return last.parts[last.parts.length - 1]
  return last
}
