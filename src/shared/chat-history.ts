import { stripToolResultUi } from './tool-result-ui'
import type { CompactionPoint, Message } from './types'

/**
 * The part of a conversation that compaction took out of the model's context. The user still sees
 * every message; the model gets a summary plus tools (search_chat_history, read_chat_history) to
 * look the original messages up. Messages are numbered #1, #2… in chat order, skipping the system
 * prompt and summaries, and summaries cite those numbers.
 */
export interface NumberedMessage {
  n: number
  message: Message
}

export interface CompactedHistory {
  /** Messages up to the latest compaction boundary, numbered */
  messages: NumberedMessage[]
  /** Number of the last compacted message (#1…#last) */
  last: number
}

const isHistoryMessage = (m: Message) => m.role !== 'system' && !m.isSummary && !m.generating

/** Chat numbers (#1, #2…) of the messages, by id */
export function numberMessages(messages: Message[]): Map<string, number> {
  const numbers = new Map<string, number>()
  let n = 0
  for (const m of messages) if (isHistoryMessage(m)) numbers.set(m.id, ++n)
  return numbers
}

function latestPoint(points?: CompactionPoint[]) {
  return points?.length ? points.reduce((a, b) => (b.createdAt > a.createdAt ? b : a)) : undefined
}

/** Compacted part of the conversation, or null when nothing was compacted */
export function getCompactedHistory(
  messages: Message[],
  compactionPoints?: CompactionPoint[]
): CompactedHistory | null {
  const point = latestPoint(compactionPoints)
  if (!point) return null
  const boundary = messages.findIndex((m) => m.id === point.boundaryMessageId)
  if (boundary === -1) return null
  const numbers = numberMessages(messages)
  const compacted = messages
    .slice(0, boundary + 1)
    .filter(isHistoryMessage)
    .map((message) => ({ n: numbers.get(message.id) as number, message }))
  if (compacted.length === 0) return null
  return { messages: compacted, last: compacted[compacted.length - 1].n }
}

function clip(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function stringify(value: unknown): string {
  if (typeof value === 'string') return value
  // tool arguments: string values as they are (code, file content), so that their words can be found
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.entries(value)
      .map(([key, v]) => `${key}: ${typeof v === 'string' ? v : stringifyJson(v)}`)
      .join(', ')
  }
  return stringifyJson(value)
}

function stringifyJson(value: unknown) {
  try {
    return JSON.stringify(value) ?? ''
  } catch {
    return String(value)
  }
}

/** Plain text of a message as the model would want to read it back */
export function historyMessageText(message: Message): string {
  const parts: string[] = []
  for (const part of message.contentParts ?? []) {
    if (part.type === 'text') parts.push(part.text)
    else if (part.type === 'image') parts.push(part.ocrResult ? `[image; text in it: ${part.ocrResult}]` : '[image]')
    else if (part.type === 'tool-call') {
      const call = `[tool ${part.toolName}(${clip(stringify(part.args), 4000)})`
      const result = part.result === undefined ? '' : ` → ${clip(stringify(stripToolResultUi(part.result)), 4000)}`
      parts.push(`${call}${result}]`)
    }
  }
  for (const file of message.files ?? []) parts.push(`[attached file: ${file.name}]`)
  for (const link of message.links ?? []) parts.push(`[link: ${link.title ? `${link.title} ` : ''}${link.url}]`)
  return parts.join('\n')
}

function header({ n, message }: NumberedMessage) {
  const date = message.timestamp ? ` · ${new Date(message.timestamp).toISOString().slice(0, 16).replace('T', ' ')}` : ''
  return `[#${n}] ${message.role}${date}`
}

// identifiers split at "_" so that "invoice" finds parse_invoice
const tokenize = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/** Crude stem so that word forms match ("договора" ~ "договор", "invoices" ~ "invoice") */
function stem(term: string) {
  if (/^\p{N}+$/u.test(term) || term.length <= 4) return term
  return term.slice(0, Math.max(4, term.length - 2))
}

export interface HistorySearchHit {
  n: number
  role: string
  snippet: string
}

/** Keyword search over the compacted messages: rarer words weigh more, the whole phrase weighs most */
export function searchHistory(history: CompactedHistory, query: string, limit = 8): HistorySearchHit[] {
  const terms = [...new Set(tokenize(query).filter((t) => t.length > 1 || /\p{N}/u.test(t)))].map(stem)
  if (terms.length === 0) return []
  const docs = history.messages.map((m) => {
    const text = historyMessageText(m.message)
    return { m, text, words: tokenize(text) }
  })
  const matches = (words: string[], term: string) => words.some((w) => w.startsWith(term))
  const idf = terms.map((term) => {
    const df = docs.filter((d) => matches(d.words, term)).length
    return df ? Math.log(1 + docs.length / df) : 0
  })
  const phrase = query.trim().toLowerCase()
  const scored = docs
    .map((d) => {
      let score = 0
      terms.forEach((term, i) => {
        if (matches(d.words, term)) score += idf[i]
      })
      if (score > 0 && phrase.includes(' ') && d.text.toLowerCase().includes(phrase)) score *= 2
      return { d, score }
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.d.m.n - b.d.m.n)
    .slice(0, limit)
  return scored.map(({ d }) => ({ n: d.m.n, role: d.m.message.role, snippet: snippet(d.text, terms, phrase) }))
}

/** Where to cut a snippet: the whole phrase, else the spot where most query words occur together */
function snippetAnchor(lower: string, terms: string[], phrase: string, width: number) {
  if (phrase.includes(' ')) {
    const at = lower.indexOf(phrase)
    if (at !== -1) return at
  }
  const hits: { pos: number; term: number }[] = []
  terms.forEach((term, i) => {
    // terms are letters and digits only, so they need no escaping; match at word starts
    for (const m of lower.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${term}`, 'gu'))) {
      if (hits.length < 2000) hits.push({ pos: m.index, term: i })
    }
  })
  if (hits.length === 0) return 0
  let best = hits[0].pos
  let bestCount = 0
  for (const h of hits) {
    const near = new Set(hits.filter((o) => Math.abs(o.pos - h.pos) <= width / 3).map((o) => o.term)).size
    if (near > bestCount || (near === bestCount && h.pos < best)) {
      best = h.pos
      bestCount = near
    }
  }
  return best
}

function snippet(text: string, terms: string[], phrase: string, width = 400) {
  const lower = text.toLowerCase()
  const at = snippetAnchor(lower, terms, phrase, width)
  const start = Math.max(0, Math.min(at - width / 3, text.length - width))
  const body = text.slice(Math.floor(start), Math.floor(start) + width).replace(/\s+/g, ' ')
  return `${start > 0 ? '…' : ''}${body}${start + width < text.length ? '…' : ''}`
}

export const HISTORY_READ_MAX_MESSAGES = 20
export const HISTORY_READ_MAX_CHARS = 40_000

/** Messages #from…#to in full (up to the size budget); `offset` continues one long message */
export function readHistory(history: CompactedHistory, from: number, to = from, offset = 0): string {
  const lo = Math.max(1, Math.floor(from))
  const hi = Math.min(history.last, Math.floor(to), lo + HISTORY_READ_MAX_MESSAGES - 1)
  if (lo > history.last) return `There are only ${history.last} messages in the compacted part of the conversation.`
  if (hi < lo) return `Nothing to read: "to" (${to}) is before "from" (${from}).`
  const out: string[] = []
  let budget = HISTORY_READ_MAX_CHARS
  for (const m of history.messages) {
    if (m.n < lo || m.n > hi) continue
    const full = historyMessageText(m.message)
    const start = lo === hi ? Math.max(0, offset) : 0
    const text = full.slice(start, start + budget)
    out.push(`${header(m)}\n${start ? `(from character ${start}) ` : ''}${text}`)
    budget -= text.length
    if (start + text.length < full.length) {
      out.push(
        `(message #${m.n} continues: ${full.length - start - text.length} more characters — read it alone with from=${m.n}, offset=${start + text.length})`
      )
      break
    }
    if (budget <= 0) break
  }
  if (hi < Math.floor(to) && Math.floor(to) <= history.last) {
    out.push(`(at most ${HISTORY_READ_MAX_MESSAGES} messages per call; continue from #${hi + 1})`)
  }
  return out.join('\n\n')
}
