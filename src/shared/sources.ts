import { z } from 'zod'

/**
 * What an answer rests on: the passages of knowledge bases the model was given, each with a number of its own in the
 * chat, and the numbers it put into its answer ("[3]"). A number that was given to no passage is only text.
 */

export const SourceSchema = z.object({
  /** the number the model knows it by; none in answers from before there were numbers */
  n: z.number().optional(),
  fileId: z.number(),
  filename: z.string(),
  /** the heading path inside the document */
  section: z.string().optional(),
  /** the passage as the model read it */
  text: z.string(),
  /** the pieces of the document it is made of */
  chunks: z.array(z.number()),
})
export type Source = z.infer<typeof SourceSchema>

/** The part of a message that is needed here (this file is used by the message's own type) */
interface AnswerLike {
  contentParts?: { type: string; text?: string; toolName?: string; args?: unknown; result?: unknown }[]
  sources?: Source[]
}

const TOOLS = ['query_knowledge_base', 'read_file_chunks', 'read_section']

const keyOf = (s: Pick<Source, 'fileId' | 'chunks'>) => `${s.fileId}:${s.chunks.join(',')}`

function toSource(raw: unknown, args: unknown): Source | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const fileId = Number(r.fileId ?? (args as { fileId?: unknown } | undefined)?.fileId)
  const chunks = Array.isArray(r.chunkIndexes) ? r.chunkIndexes.map(Number) : [Number(r.chunkIndex)]
  if (!Number.isFinite(fileId) || typeof r.text !== 'string' || !r.text.trim() || chunks.some(Number.isNaN)) return null
  return {
    ...(typeof r.source === 'number' ? { n: r.source } : {}),
    fileId,
    filename: typeof r.filename === 'string' ? r.filename : '',
    ...(typeof r.section === 'string' && r.section && r.section !== '(intro)' ? { section: r.section } : {}),
    text: r.text,
    chunks,
  }
}

/** The passages the model got while it wrote this answer, each once, in the order they came */
export function foundIn(message: AnswerLike): Source[] {
  const out = new Map<string, Source>()
  for (const part of message.contentParts ?? []) {
    if (part.type !== 'tool-call' || !TOOLS.includes(part.toolName ?? '')) continue
    const result = part.result as unknown
    const list = Array.isArray(result) ? result : [result]
    for (const raw of list) {
      const source = toSource(raw, part.args)
      if (source && !out.has(keyOf(source))) out.set(keyOf(source), source)
    }
  }
  return [...out.values()]
}

/** All that the numbers of this answer may mean: what it found, and what it took from earlier in the chat */
export function sourcesFor(message: AnswerLike): Source[] {
  const found = foundIn(message)
  const own = new Set(found.map((s) => s.n))
  return [...found, ...(message.sources ?? []).filter((s) => s.n !== undefined && !own.has(s.n))]
}

/** "[3]", "[3, 5]", "【3】", "[source 3]", "[источник 3]"; "[#12]" is a message of the chat and no source */
const CITATION =
  /[[【]\s*(?:(?:sources?|источники?)\s*:?\s*)?№?\s*(\d{1,5}(?:\s*[,;]\s*\d{1,5})*)\s*(?:†[^\]】]*)?[\]】]/giu

/** A text cut at the numbers of known sources: words, and numbers. What is not known stays in the words. */
export function splitCitations(text: string, known: (n: number) => boolean): (string | number)[] {
  const out: (string | number)[] = []
  let words = ''
  let last = 0
  for (const m of text.matchAll(CITATION)) {
    const numbers = m[1].split(/[,;]/).map(Number)
    if (!numbers.some(known)) continue
    // the number stands right at the word it is about, and does not go to the next line without it
    words += text.slice(last, m.index).replace(/[ \t\u00a0]+$/, '')
    for (const n of numbers) {
      if (known(n)) {
        if (words) out.push(words)
        words = ''
        out.push(n)
      } else words += ` [${n}]`
    }
    last = m.index + m[0].length
  }
  words += text.slice(last)
  if (words) out.push(words)
  return out
}

const textOf = (message: AnswerLike) =>
  (message.contentParts ?? []).flatMap((p) => (p.type === 'text' ? [p.text ?? ''] : [])).join('\n')

/** The sources whose numbers stand in the answer, in the order they are met */
export function citedIn(message: AnswerLike): Source[] {
  const byNumber = new Map(sourcesFor(message).map((s) => [s.n, s]))
  const out = new Set<Source>()
  for (const part of splitCitations(textOf(message), (n) => byNumber.has(n))) {
    const source = typeof part === 'number' ? byNumber.get(part) : undefined
    if (source) out.add(source)
  }
  return [...out]
}

/** What is shown under an answer: the sources it names, or else all that the model read for it */
export function shownSources(message: AnswerLike): { cited: boolean; list: Source[] } {
  const cited = citedIn(message)
  return cited.length > 0 ? { cited: true, list: cited } : { cited: false, list: foundIn(message) }
}

const withoutExtension = (name: string) => name.replace(/\.[a-z0-9]{1,5}$/i, '')
const lastHeading = (section: string) => section.split(' › ').pop() ?? section

/** Short names for a list of sources: the document, and its section where the document is there more than once */
export function sourceLabels(list: Source[]): string[] {
  const count = new Map<number, number>()
  for (const s of list) count.set(s.fileId, (count.get(s.fileId) ?? 0) + 1)
  return list.map((s) => {
    const name = withoutExtension(s.filename)
    return (count.get(s.fileId) ?? 0) > 1 && s.section ? `${name}: ${lastHeading(s.section)}` : name
  })
}

/** An answer that leaves the app: its numbers mean nothing there without what they stand for */
export function withSourceList(text: string, message: AnswerLike): string {
  const lines = citedIn(message).map((s) => `- [${s.n}] ${s.filename}${s.section ? ` › ${s.section}` : ''}`)
  return lines.length > 0 ? `${text.trimEnd()}\n\n${lines.join('\n')}` : text
}

/** An answer for a program: no numbers */
export function withoutCitations(text: string, message: AnswerLike): string {
  const known = new Set(citedIn(message).map((s) => s.n))
  if (known.size === 0) return text
  return splitCitations(text, (n) => known.has(n))
    .filter((p) => typeof p === 'string')
    .join('')
}

/** The sentence a number stands after: what the source is said to say */
export function claimBefore(text: string): string {
  const sentences = text.split(/(?<=[.!?…])\s+|\n+/).filter((s) => s.trim().length > 2)
  return sentences.pop()?.trim() ?? ''
}

/** Gives numbers to passages for as long as one answer is written, and knows those of the chat before it */
export interface SourceRegistry {
  /** the number of a passage; one that was given before keeps its number */
  add(source: Omit<Source, 'n'>): number
  /** what the answer names and did not find itself: kept with it, as the messages it is from may go */
  takenBy(message: AnswerLike): Source[] | undefined
}

export function createSourceRegistry(before: AnswerLike[]): SourceRegistry {
  const byNumber = new Map<number, Source>()
  const byKey = new Map<string, number>()
  let last = 0
  const keep = (s: Source) => {
    if (s.n === undefined) return
    last = Math.max(last, s.n)
    byNumber.set(s.n, s)
    // the text may have changed since; then it is another passage
    byKey.set(`${keyOf(s)}\n${s.text}`, s.n)
  }
  for (const m of before) for (const s of sourcesFor(m)) keep(s)
  return {
    add(source) {
      const known = byKey.get(`${keyOf(source)}\n${source.text}`)
      if (known !== undefined) return known
      const n = last + 1
      keep({ ...source, n })
      return n
    },
    takenBy(message) {
      const own = new Set(foundIn(message).map((s) => s.n))
      const taken = new Map<number, Source>()
      for (const part of splitCitations(textOf(message), (n) => byNumber.has(n) && !own.has(n))) {
        const source = typeof part === 'number' ? byNumber.get(part) : undefined
        if (source && typeof part === 'number') taken.set(part, source)
      }
      return taken.size > 0 ? [...taken.values()] : undefined
    },
  }
}
