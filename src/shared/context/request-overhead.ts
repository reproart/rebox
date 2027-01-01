import type { Message, Session } from '../types'
import { roughTokens } from './tool-history'

/**
 * What Rebox adds to every request besides the conversation: the standing part of the tail (the date, the rules, the
 * instructions of the tools; see model-calls/tail-context.ts) and the descriptions of the tools. It is in each request
 * once and never in the history, so it is counted once, however long the chat is.
 *
 * What the tail holds for one message only (finds in other chats and notes, how to answer a Telegram message, the
 * results of a search for a model without tools) is not part of it: the next request does not have it.
 *
 * It is known only when a request is built, so the answer keeps the number, and the counter and the automatic
 * compaction read it from the newest one.
 */
export function estimateRequestOverhead(standingTail: string, tools: unknown[]): number {
  let descriptions = ''
  try {
    descriptions = tools.length > 0 ? JSON.stringify(tools) : ''
  } catch {
    // a description that cannot be written as JSON is not counted
  }
  return roughTokens(standingTail) + roughTokens(descriptions)
}

/** What decides the rules and tools of a request, as far as the input box can know it before one is built */
export interface RequestSetup {
  modelUsesTools: boolean
  webBrowsing: boolean
  knowledgeBases: number
  zimBooks: number
  settings: {
    mcp?: {
      enabledBuiltinServers?: string[]
      servers?: { id: string; enabled?: boolean }[]
      fileAccess?: { folders?: string[]; allowWrite?: boolean }
      toolsOnDemand?: boolean
    }
    notesForModel?: boolean
    notesProtocol?: boolean
    workingRules?: boolean
    visualHints?: boolean
    injectDefaultMetadata?: boolean
    toolResultsInHistory?: string
    picturesInChat?: boolean
  }
  /** the servers a chat is limited to */
  chatServers?: string[]
}

/** The same setup gives the same key, and so the same size, near enough to show before the first answer of a chat */
export function requestSetupKey({ settings, ...setup }: RequestSetup): string {
  const allowed = (id: string) => !setup.chatServers || setup.chatServers.includes(id)
  const text = JSON.stringify([
    setup.modelUsesTools,
    setup.webBrowsing,
    setup.knowledgeBases > 0,
    setup.zimBooks > 0,
    (settings.mcp?.enabledBuiltinServers ?? []).filter(allowed).sort(),
    (settings.mcp?.servers ?? [])
      .filter((s) => s.enabled && allowed(s.id))
      .map((s) => s.id)
      .sort(),
    (settings.mcp?.fileAccess?.folders ?? []).length > 0,
    settings.mcp?.fileAccess?.allowWrite === true,
    settings.notesForModel === true,
    settings.notesProtocol === true,
    settings.workingRules !== false,
    settings.visualHints !== false,
    settings.injectDefaultMetadata !== false,
    settings.toolResultsInHistory === 'always',
    settings.picturesInChat !== false,
    settings.mcp?.toolsOnDemand === true,
  ])
  // short, because it is kept with every answer (FNV-1a)
  let hash = 0x811c9dc5
  for (let n = 0; n < text.length; n++) hash = Math.imul(hash ^ text.charCodeAt(n), 0x01000193)
  return (hash >>> 0).toString(36)
}

export const KNOWN_SETUPS_MAX = 20

/** The sizes known by setup, with this one added; the oldest go */
export function rememberOverhead(known: Record<string, number>, setup: string, tokens: number): Record<string, number> {
  if (known[setup] === tokens) return known
  const rest = Object.entries(known).filter(([key]) => key !== setup)
  return Object.fromEntries([...rest, [setup, tokens]].slice(-KNOWN_SETUPS_MAX))
}

const newest = (messages: Message[]) => {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].requestOverhead !== undefined) return messages[i]
  return undefined
}

type Chat = Pick<Session, 'messages' | 'threads'>

function lastMeasured(session: Chat | null | undefined): Message | undefined {
  if (!session) return undefined
  const threads = session.threads ?? []
  return newest(session.messages) ?? (threads.length > 0 ? newest(threads[threads.length - 1].messages) : undefined)
}

/** The overhead of the chat's last request; a chapter without an answer yet takes that of the chapter before it */
export function requestOverheadOf(session: Chat | null | undefined): number {
  return lastMeasured(session)?.requestOverhead ?? 0
}

/**
 * The overhead of the request the user is about to make: that of the last one while nothing was switched, else what
 * the same setup took in any chat, else the last one all the same.
 */
export function expectedOverhead(
  session: Chat | null | undefined,
  setup: string,
  known: Record<string, number>
): number {
  const last = lastMeasured(session)
  if (last?.requestOverhead !== undefined && last.requestSetup === setup) return last.requestOverhead
  return known[setup] ?? last?.requestOverhead ?? 0
}
