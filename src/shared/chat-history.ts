import { isSecondPassPart } from './second-pass'
import { isTelegramMessage } from './telegram-tag'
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
const isContent = (m: Message) => isHistoryMessage(m) && !m.error && !m.errorCode

/** Chat numbers (#1, #2…) of the messages, by id */
export function numberMessages(messages: Message[]): Map<string, number> {
  const numbers = new Map<string, number>()
  let n = 0
  for (const m of messages) if (isHistoryMessage(m)) numbers.set(m.id, ++n)
  return numbers
}

/**
 * Everything of this conversation the model cannot see now: what compaction took out of the context
 * plus what the context limit (number of messages) cuts off. The user sees all of it; the model
 * gets what is in `context` and can look the rest up. Null when the model sees everything.
 */
export function getHiddenHistory(messages: Message[], context: Message[]): CompactedHistory | null {
  const inContext = new Set(context.map((m) => m.id))
  const numbers = numberMessages(messages)
  const hidden = messages
    .filter((m) => isContent(m) && !inContext.has(m.id))
    .map((message) => ({ n: numbers.get(message.id) as number, message }))
  if (hidden.length === 0) return null
  return { messages: hidden, last: hidden[hidden.length - 1].n }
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
    if (isSecondPassPart(part)) continue // the check's card: the final answer in the message is what counts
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

/** A chat's chapters, as far as searching goes (see "New Chapter": a mark inside one chat) */
export interface ChatChapters {
  messages: Message[]
  threadName?: string
  threads?: { name: string; messages: Message[] }[]
}

export interface Chapter {
  /** 1 is the chapter that began first */
  number: number
  name: string
  messages: Message[]
  current: boolean
  /** When it began, as YYYY-MM-DD */
  date?: string
}

function beganAt(messages: Message[]): number | undefined {
  return messages.find((m) => m.role !== 'system' && m.timestamp !== undefined)?.timestamp
}

/**
 * The chapters of a chat in the order they began, numbered from 1. The order of `threads` says nothing
 * (Switch trades the current chapter with an old one), the time of the first message does.
 */
export function chaptersOf(chat: ChatChapters): Chapter[] {
  const all = [
    ...(chat.threads ?? []).map((t) => ({ name: t.name, messages: t.messages, current: false })),
    { name: chat.threadName ?? '', messages: chat.messages, current: true },
  ]
  const keyed = all.map((c, i) => ({
    c,
    i,
    at:
      beganAt(c.messages) ?? (c.current && !c.messages.some((m) => m.role !== 'system') ? Number.POSITIVE_INFINITY : 0),
  }))
  keyed.sort((a, b) => a.at - b.at || a.i - b.i)
  return keyed.map(({ c, at }, k) => ({
    ...c,
    number: k + 1,
    ...(Number.isFinite(at) && at > 0 ? { date: new Date(at).toISOString().slice(0, 10) } : {}),
  }))
}

/** A chapter other than the current one: whole, because none of it is in the model's context */
export interface ChapterHistory {
  number: number
  name: string
  date?: string
  history: CompactedHistory
}

/**
 * The chapters of the chat before and after the current one, to look up. What of them is in `context` (the
 * exchanges a new chapter takes along) is left out. Numbers inside a chapter are its own (#1, #2…).
 */
export function otherChapters(chat: ChatChapters, context: Message[] = []): ChapterHistory[] {
  const inContext = new Set(context.map((m) => m.id))
  const out: ChapterHistory[] = []
  for (const chapter of chaptersOf(chat)) {
    if (chapter.current) continue
    const numbers = numberMessages(chapter.messages)
    const messages = chapter.messages
      .filter((m) => isContent(m) && !inContext.has(m.id))
      .map((message) => ({ n: numbers.get(message.id) as number, message }))
    if (messages.length === 0) continue
    out.push({
      number: chapter.number,
      name: chapter.name,
      ...(chapter.date ? { date: chapter.date } : {}),
      history: { messages, last: messages[messages.length - 1].n },
    })
  }
  return out
}

/** The chapter with this number, or undefined */
export function chapterOf(chat: ChatChapters, number: number): Chapter | undefined {
  return chaptersOf(chat).find((c) => c.number === number)
}

export function chapterCountOf(chat: ChatChapters): number {
  return chat.threads?.length ? chat.threads.length + 1 : 1
}

/** The number of the current chapter among the chapters of its chat */
export function currentChapterNumber(chat: ChatChapters): number {
  return chaptersOf(chat).find((c) => c.current)?.number ?? 1
}

export interface HistorySearchHit {
  /** Which chapter, when the chat has more than one */
  chapter?: number
  chapterName?: string
  n: number
  role: string
  snippet: string
}

/** A message prepared for searching: its text and the same text in lower case */
export interface SearchDocument {
  text: string
  lower: string
}

export function toSearchDocument(text: string): SearchDocument {
  return { text, lower: text.toLowerCase() }
}

const wordStart = (term: string) => new RegExp(`(?<![\\p{L}\\p{N}])${term}`, 'u')

/**
 * Ranks documents for a query: rarer words weigh more, the whole phrase weighs most. Terms match at
 * the start of a word, so word forms are found. Returns document indexes, best first, with the
 * parameters the snippet needs.
 */
function rank(docs: SearchDocument[], query: string, limit: number) {
  const terms = [...new Set(tokenize(query).filter((t) => t.length > 1 || /\p{N}/u.test(t)))].map(stem)
  if (terms.length === 0) return { terms, phrase: '', ranked: [] as number[] }
  const patterns = terms.map(wordStart)
  const found = docs.map((d) => patterns.map((re) => re.test(d.lower)))
  const idf = terms.map((_, i) => {
    const df = found.filter((f) => f[i]).length
    return df ? Math.log(1 + docs.length / df) : 0
  })
  const phrase = query.trim().toLowerCase()
  const scored: { i: number; score: number }[] = []
  docs.forEach((d, i) => {
    let score = 0
    terms.forEach((_, k) => {
      if (found[i][k]) score += idf[k]
    })
    if (score > 0 && phrase.includes(' ') && d.lower.includes(phrase)) score *= 2
    if (score > 0) scored.push({ i, score })
  })
  scored.sort((a, b) => b.score - a.score || a.i - b.i)
  // A message that has one common word of a longer query is noise once others have several of them
  // ("Rebox обзор проект" must not return a chat that only mentions "проект"). One rare word still
  // counts: it is kept when its score is high enough on its own.
  const covered = (i: number) => found[i].filter(Boolean).length
  const widest = scored.reduce((m, x) => Math.max(m, covered(x.i)), 0)
  const needed = widest >= 2 ? Math.max(2, Math.ceil(widest / 2)) : 1
  const best = scored[0]?.score ?? 0
  const kept = scored.filter((x) => covered(x.i) >= needed || x.score >= best * 0.5)
  return { terms, phrase, ranked: kept.slice(0, limit).map((x) => x.i) }
}

/** Keyword search over the messages the model cannot see */
export function searchHistory(history: CompactedHistory, query: string, limit = 8): HistorySearchHit[] {
  const docs = history.messages.map((m) => toSearchDocument(historyMessageText(m.message)))
  const { terms, phrase, ranked } = rank(docs, query, limit)
  return ranked.map((i) => ({
    n: history.messages[i].n,
    role: history.messages[i].message.role,
    snippet: snippet(docs[i].text, terms, phrase),
  }))
}

/** A part of a chat to search: messages that are numbered in their own chapter */
export interface SearchPart {
  /** Set when the chat has several chapters; goes into the hits */
  chapter?: { number: number; name: string }
  history: CompactedHistory
}

/**
 * The parts of a chat that are outside the model's context and can be searched: the hidden part of the current
 * chapter and the other chapters (the tools and the recall search the same).
 */
export function memoryParts(
  hidden: CompactedHistory | null,
  chapters: ChapterHistory[],
  currentChapter?: number
): SearchPart[] {
  const parts: SearchPart[] = []
  if (hidden) {
    const here = chapters.length > 0 && currentChapter !== undefined ? { number: currentChapter, name: '' } : undefined
    parts.push({ history: hidden, ...(here ? { chapter: here } : {}) })
  }
  for (const c of chapters) parts.push({ history: c.history, chapter: { number: c.number, name: c.name } })
  return parts
}

/** Keyword search over several parts (the hidden part of the current chapter, other chapters) at once */
export function searchParts(parts: SearchPart[], query: string, limit = 8): HistorySearchHit[] {
  const flat = parts.flatMap((part) => part.history.messages.map((m) => ({ part, m })))
  const docs = flat.map(({ m }) => toSearchDocument(historyMessageText(m.message)))
  const { terms, phrase, ranked } = rank(docs, query, limit)
  return ranked.map((i) => ({
    ...(flat[i].part.chapter
      ? {
          chapter: flat[i].part.chapter.number,
          ...(flat[i].part.chapter.name ? { chapterName: flat[i].part.chapter.name } : {}),
        }
      : {}),
    n: flat[i].m.n,
    role: flat[i].m.message.role,
    snippet: snippet(docs[i].text, terms, phrase),
  }))
}

/** Keyword search over plain texts (word forms, rarer words weigh more): the indexes of the best, with a snippet each */
export function searchTexts(texts: string[], query: string, limit = 8): { index: number; snippet: string }[] {
  const docs = texts.map((t) => toSearchDocument(t))
  const { terms, phrase, ranked } = rank(docs, query, limit)
  return ranked.map((i) => ({ index: i, snippet: snippet(docs[i].text, terms, phrase) }))
}

/** One message of some chat, for searching across chats */
export interface ChatDocument extends SearchDocument {
  chatId: string
  chat: string
  chapter?: number
  chapterName?: string
  n: number
  role: string
  timestamp?: number
  /** the message came from or went to Telegram (see telegram-tag.ts) */
  telegram?: boolean
}

export interface ChatSearchHit {
  chat: string
  chatId: string
  /** Which chapter of that chat, when it has more than one */
  chapter?: number
  chapterName?: string
  n: number
  role: string
  date?: string
  snippet: string
}

/** Max characters of one message that are kept for searching across chats (reading gets all of it) */
export const CHAT_DOCUMENT_MAX_CHARS = 8000

/**
 * Searchable messages of one chat, numbered like in the chat (#1, #2…). Every chapter is indexed, numbered
 * within itself; with more than one, the hits say which chapter they are from.
 */
export function chatDocuments(chatId: string, chat: string, chapters: ChatChapters | Message[]): ChatDocument[] {
  const list: { number?: number; name: string; messages: Message[] }[] = Array.isArray(chapters)
    ? [{ name: '', messages: chapters }]
    : chaptersOf(chapters).length > 1
      ? chaptersOf(chapters)
      : [{ name: '', messages: chapters.messages }]
  const docs: ChatDocument[] = []
  for (const part of list) {
    const numbers = numberMessages(part.messages)
    for (const [index, message] of part.messages.entries()) {
      if (!isContent(message)) continue
      const text = clip(historyMessageText(message), CHAT_DOCUMENT_MAX_CHARS)
      if (!text.trim()) continue
      docs.push({
        ...toSearchDocument(text),
        chatId,
        chat,
        ...(part.number !== undefined
          ? { chapter: part.number, ...(part.name ? { chapterName: part.name } : {}) }
          : {}),
        n: numbers.get(message.id) as number,
        role: message.role,
        timestamp: message.timestamp,
        ...(isTelegramMessage(message, part.messages[index - 1]) ? { telegram: true } : {}),
      })
    }
  }
  return docs
}

/** Keyword search over messages of many chats */
export function searchChats(
  all: ChatDocument[],
  query: string,
  limit = 8,
  options: { onlyTelegram?: boolean } = {}
): ChatSearchHit[] {
  const docs = options.onlyTelegram ? all.filter((d) => d.telegram) : all
  if (options.onlyTelegram && !query.trim()) {
    // no words: what went to Telegram most recently
    const newest = [...docs].sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0)).slice(0, limit)
    return newest.map((d) => ({
      chat: d.chat,
      chatId: d.chatId,
      ...(d.chapter !== undefined
        ? { chapter: d.chapter, ...(d.chapterName ? { chapterName: d.chapterName } : {}) }
        : {}),
      n: d.n,
      role: d.role,
      ...(d.timestamp ? { date: new Date(d.timestamp).toISOString().slice(0, 10) } : {}),
      snippet: snippet(d.text, [], ''),
    }))
  }
  const { terms, phrase, ranked } = rank(docs, query, limit)
  return ranked.map((i) => ({
    chat: docs[i].chat,
    chatId: docs[i].chatId,
    ...(docs[i].chapter !== undefined
      ? { chapter: docs[i].chapter, ...(docs[i].chapterName ? { chapterName: docs[i].chapterName } : {}) }
      : {}),
    n: docs[i].n,
    role: docs[i].role,
    ...(docs[i].timestamp ? { date: new Date(docs[i].timestamp as number).toISOString().slice(0, 10) } : {}),
    snippet: snippet(docs[i].text, terms, phrase),
  }))
}

/** All content messages of a chat as a readable history (to read a chat other than the current one) */
export function wholeHistory(messages: Message[]): CompactedHistory {
  const numbers = numberMessages(messages)
  const all = messages.filter(isContent).map((message) => ({ n: numbers.get(message.id) as number, message }))
  return { messages: all, last: all.length ? all[all.length - 1].n : 0 }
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
