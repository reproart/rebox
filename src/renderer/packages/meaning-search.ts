/**
 * The search of the chats by meaning, beside the search by the very words (see searchSessions): messages that say the
 * thing in other words. The texts are compared in the main process with the local embedding model.
 */
import { parseTelegramTag } from '@shared/telegram-tag'
import type { Message, Session } from '@shared/types'
import { getMessageText } from '@shared/utils/message'
import platform from '@/platform'
import storage from '@/storage'
import { StorageKeyGenerator } from '@/storage/StoreStorage'
import { getMetaStorage } from '@/stores/chatStore'
import { searchableMessages } from '@/stores/sessionHelpers'

export interface MeaningHit {
  session: Session
  message: Message
  /** the part of the message that is close to the query */
  passage: string
  similarity: number
}

/** The same bar as for the knowledge base and the notes: below it two texts are not about the same thing */
const THRESHOLD = 0.35
const PASSAGE_CHARS = 800
/** Shorter than this a piece says too little to be compared */
const MIN_CHARS = 15
const PAGE = 30
const BATCH = 2000

/** A message cut at blank lines into pieces of a size that can be compared and shown */
export function passagesOf(text: string): string[] {
  const out: string[] = []
  let current = ''
  const flush = () => {
    if (current.trim().length >= MIN_CHARS) out.push(current.trim())
    current = ''
  }
  for (const paragraph of text.split(/\n\s*\n/)) {
    if (current && current.length + paragraph.length > PASSAGE_CHARS) flush()
    current = current ? `${current}\n\n${paragraph}` : paragraph
    while (current.length > PASSAGE_CHARS) {
      const line = current.lastIndexOf('\n', PASSAGE_CHARS)
      const space = current.lastIndexOf(' ', PASSAGE_CHARS)
      const cut = line > PASSAGE_CHARS / 2 ? line : space > PASSAGE_CHARS / 2 ? space : PASSAGE_CHARS
      const rest = current.slice(cut)
      current = current.slice(0, cut)
      flush()
      current = rest.trimStart()
    }
  }
  flush()
  return out
}

async function* sessions(sessionId?: string): AsyncGenerator<Session[]> {
  const read = (id: string) => storage.getItem<Session | null>(StorageKeyGenerator.session(id), null)
  if (sessionId) {
    const session = await read(sessionId)
    if (session) yield [session]
    return
  }
  const meta = await getMetaStorage()
  let cursor: number | null = 0
  while (cursor !== null) {
    const page: Awaited<ReturnType<typeof meta.getPage>> = await meta.getPage(cursor, PAGE)
    const found = await Promise.all(page.items.map((m) => read(m.id)))
    yield found.filter((s): s is Session => !!s)
    cursor = page.nextCursor
  }
}

export async function searchByMeaning(
  query: string,
  options: {
    /** only this chat */
    sessionId?: string
    /** messages already shown, as `chat:message` */
    exclude: Set<string>
    limit?: number
    /** true once another search has been started or the window closed */
    stale: () => boolean
    /** the best so far, after each part of the chats */
    onResult: (hits: MeaningHit[]) => void
  }
): Promise<'done' | 'no-model'> {
  const { text, telegram } = parseTelegramTag(query)
  const wanted = text.trim()
  if (platform.type !== 'desktop' || wanted.length < 3) return 'done'
  const limit = options.limit ?? 10
  let best: MeaningHit[] = []
  for await (const page of sessions(options.sessionId)) {
    if (options.stale()) return 'done'
    const items: Omit<MeaningHit, 'similarity'>[] = []
    for (const session of page) {
      for (const message of searchableMessages(session, telegram)) {
        if (message.role !== 'user' && message.role !== 'assistant') continue
        if (options.exclude.has(`${session.id}:${message.id}`)) continue
        for (const passage of passagesOf(getMessageText(message))) items.push({ session, message, passage })
      }
    }
    for (let from = 0; from < items.length; from += BATCH) {
      const part = items.slice(from, from + BATCH)
      const scores = (await window.electronAPI.invoke(
        'local-embeddings:score',
        wanted,
        part.map((i) => i.passage)
      )) as number[] | null
      if (options.stale()) return 'done'
      if (!scores) return 'no-model'
      part.forEach((item, i) => {
        if (scores[i] >= THRESHOLD) best.push({ ...item, similarity: scores[i] })
      })
    }
    // the closest passage of each message, and the same words copied to another chat once
    const messages = new Set<string>()
    const texts = new Set<string>()
    best = best
      .sort((a, b) => b.similarity - a.similarity)
      .filter((hit) => {
        const key = `${hit.session.id}:${hit.message.id}`
        if (messages.has(key) || texts.has(hit.passage)) return false
        messages.add(key)
        texts.add(hit.passage)
        return true
      })
      .slice(0, limit)
    options.onResult(best)
  }
  return 'done'
}
