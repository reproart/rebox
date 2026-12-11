/**
 * Notes: pieces of text the user saved from a chat (a selected passage, or a whole answer) to keep and use again.
 * A note stands on its own: deleting the chat it came from does not delete it. Like chats, notes carry tags in their
 * text (`#work`, see tags.ts), so there is no separate list of tags.
 */

import { searchTexts } from './chat-history'
import { extractTags, hasAllTags, normalizeTag } from './tags'

export interface NoteSource {
  sessionId: string
  /** the chat's name when the note was saved, shown when the chat is gone */
  sessionName: string
  messageId?: string
}

export interface Note {
  id: string
  text: string
  createdAt: number
  updatedAt?: number
  source?: NoteSource
}

export const NOTE_TEXT_MAX = 50_000
export const NOTES_MAX = 5000

/** A note from the text, or null when the text is empty */
export function makeNote(text: string, source: NoteSource | undefined, id: string, now = Date.now()): Note | null {
  const clean = text.replace(/\r\n?/g, '\n').trim().slice(0, NOTE_TEXT_MAX)
  if (!clean) return null
  return {
    id,
    text: clean,
    createdAt: now,
    ...(source ? { source: { ...source, sessionName: source.sessionName.slice(0, 200) } } : {}),
  }
}

/** The notes of whatever was stored or imported: only valid ones, each id once, newest first, within the limits */
export function cleanNotes(raw: unknown): Note[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: Note[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const n = item as Partial<Note>
    if (typeof n.id !== 'string' || !n.id || seen.has(n.id) || typeof n.text !== 'string' || !n.text.trim()) continue
    seen.add(n.id)
    const src = n.source
    out.push({
      id: n.id,
      text: n.text.slice(0, NOTE_TEXT_MAX),
      createdAt: typeof n.createdAt === 'number' ? n.createdAt : 0,
      ...(typeof n.updatedAt === 'number' ? { updatedAt: n.updatedAt } : {}),
      ...(src && typeof src.sessionId === 'string' && typeof src.sessionName === 'string'
        ? {
            source: {
              sessionId: src.sessionId,
              sessionName: src.sessionName,
              ...(typeof src.messageId === 'string' ? { messageId: src.messageId } : {}),
            },
          }
        : {}),
    })
  }
  return out.sort((a, b) => b.createdAt - a.createdAt).slice(0, NOTES_MAX)
}

/** Notes that contain `query` (ignoring case); all of them for an empty query */
export function searchNotes(notes: Note[], query: string): Note[] {
  const q = query.trim().toLocaleLowerCase()
  return q ? notes.filter((n) => n.text.toLocaleLowerCase().includes(q)) : notes
}

export interface NoteHit {
  id: string
  /** YYYY-MM-DD */
  date: string
  tags: string[]
  /** the chat the note came from, when it said */
  chat?: string
  snippet: string
}

const isoDate = (time: number) => (time > 0 ? new Date(time).toISOString().slice(0, 10) : '')

/**
 * Notes for the model: the best matches of a keyword query (word forms found, rarer words weigh more), each with a
 * snippet; with `tag`, only notes that carry it. Without a query, the newest notes of that tag (or the newest).
 */
export function searchNotesForModel(
  notes: Note[],
  query: string,
  options: { limit?: number; tag?: string } = {}
): NoteHit[] {
  const limit = options.limit ?? 8
  const pool = options.tag ? notes.filter((n) => hasAllTags(n.text, [normalizeTag(options.tag as string)])) : notes
  const hit = (n: Note, snippet: string): NoteHit => ({
    id: n.id,
    date: isoDate(n.createdAt),
    tags: extractTags(n.text),
    ...(n.source?.sessionName ? { chat: n.source.sessionName } : {}),
    snippet,
  })
  if (!query.trim()) return pool.slice(0, limit).map((n) => hit(n, n.text.replace(/\s+/g, ' ').slice(0, 400)))
  return searchTexts(
    pool.map((n) => n.text),
    query,
    limit
  ).map((r) => hit(pool[r.index], r.snippet))
}
