/**
 * The shared-notes protocol (notes-protocol/1.1): the tools and the system block a client gives the model for the user's
 * notes library, exactly as a "notes" adapter is trained with them (gb10-repo, native/train/notes: protocol.py and
 * PROTOCOL.md). Hermes speaks it too, so one adapter serves both clients. Keep these texts identical to protocol.py:
 * a model trained on them reads them word for word.
 *
 * Read-only: search and read the files of the notes folder. Rebox's own notes (snippets saved in the app) and writing
 * notes are not part of it.
 */

export const NOTES_PROTOCOL_VERSION = 'notes-protocol/1.1'
export const PROTOCOL_SEARCH = 'search_notes'
export const PROTOCOL_READ = 'read_note'
export const PROTOCOL_DEFAULT_LIMIT = 6
export const PROTOCOL_MAX_LIMIT = 20
/** One result's text: the matched part of a note (read_note gives the whole) */
export const PROTOCOL_RESULT_CHARS = 1200
export const PROTOCOL_READ_CHARS = 30_000

export const NOTES_PROTOCOL_SYSTEM =
  '## Shared notes\n' +
  'You and the user keep a shared library of notes: Markdown files in folders, written by both of you. It holds ' +
  'what the user knows, decided and plans: projects, people, places, purchases, settings, ideas. Look in it before ' +
  'answering anything about the user or their affairs, even when they do not mention notes; answer general ' +
  `knowledge from what you know. ${PROTOCOL_SEARCH} finds notes by meaning and words (query), by an exact piece of text ` +
  '(exact: a name, a number, a code) and by #tags (tags; alone, it lists the newest notes with them); ' +
  `${PROTOCOL_READ} reads one note whole. Search again with other words, in the other language, or by a tag when the ` +
  "first search misses. A note may be out of date or someone's opinion (written_by says who wrote it). Say which " +
  'note an answer comes from; when the notes do not have it, say so instead of guessing.\n\n' +
  // 1.1: how to search
  'How to search: a few key words work better than the whole question. The notes may be written in another ' +
  'language than the question: search in that language too. For a name, a model, a number or a code, also try ' +
  'exact. A hit shows only the matching part of a note: when the right note is found but that part does not hold ' +
  `the answer, read the note with ${PROTOCOL_READ} before deciding. Say the notes do not have something only after another ` +
  'wording or language and a read of the most likely note. A question about "my", "our", "I noted", or about ' +
  "settings, limits and plans, is about the user's notes, not about you or this chat."

export const PROTOCOL_SEARCH_DESCRIPTION =
  'Search the shared notes library. query: by meaning and words, in any language. exact: notes ' +
  'containing this text (case does not matter). tags: only notes with these #tags and without those ' +
  'written -#tag; with neither query nor exact, the newest notes with them. Returns for each hit the ' +
  "note's id, title, folder, date, tags, the section and its text, who wrote it and how it matched; " +
  `read the whole note with ${PROTOCOL_READ}.`

export const PROTOCOL_SEARCH_PARAMETERS = {
  type: 'object',
  properties: {
    query: { type: 'string', description: 'What to look for, as a question or phrase.' },
    exact: { type: 'string', description: 'A piece of text the note must contain.' },
    tags: {
      type: 'array',
      items: { type: 'string' },
      description: 'Only notes with these #tags, and without those written -#tag, e.g. ["#trip", "-#done"].',
    },
    limit: {
      type: 'integer',
      description: `Maximum results (default ${PROTOCOL_DEFAULT_LIMIT}, at most ${PROTOCOL_MAX_LIMIT}).`,
    },
  },
  required: [] as string[],
}

export const PROTOCOL_READ_DESCRIPTION = `Read one note whole, by the id from ${PROTOCOL_SEARCH}.`

export const PROTOCOL_READ_PARAMETERS = {
  type: 'object',
  properties: { id: { type: 'string', description: `The note id from a ${PROTOCOL_SEARCH} result.` } },
  required: ['id'],
}

/**
 * JSON as Python's json.dumps(ensure_ascii=False) writes it (", " and ": " between items): the tool results the
 * adapter was trained on came from the Python library, and the same text tokenizes the same.
 */
export function pyJson(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (Array.isArray(value)) return `[${value.map(pyJson).join(', ')}]`
  if (typeof value === 'object') {
    const parts = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${JSON.stringify(k)}: ${pyJson(v)}`)
    return `{${parts.join(', ')}}`
  }
  return 'null'
}

export const protocolNfc = (text: string) => text.normalize('NFC')
/** case, ё/е and the Unicode form do not matter */
export const protocolFold = (text: string) => protocolNfc(text).toLowerCase().replace(/ё/g, 'е')

// #tags as the protocol reads them (Hermes' rules): lowercased, not in code, not in the name of a linked note, not all
// digits
const TAG_FENCE = /^[ \t]*(```|~~~)/
const INLINE_CODE = /`[^`\n]*`/g
const NOTE_LINK = /\[\[[^[\]\n]*\]\]/g
const TAG = /(?:^|[\s([{"'«„—-])#([\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/gu

export function protocolTags(text: string): Set<string> {
  const found = new Set<string>()
  let fenced = false
  for (const line of text.split('\n')) {
    if (TAG_FENCE.test(line)) {
      fenced = !fenced
      continue
    }
    if (fenced) continue
    for (const m of line.replace(INLINE_CODE, ' ').replace(NOTE_LINK, ' ').matchAll(TAG)) {
      const tag = m[1].replace(/[-/]+$/, '').toLowerCase()
      if (tag && !/^\d+$/.test(tag)) found.add(tag)
    }
  }
  return found
}

/** ["#trip", "-#done"] (or "#trip -#done") as the tags a note must have and must not have */
export function parseTagFilter(tags: unknown): { have: string[]; lack: string[] } {
  const items = typeof tags === 'string' ? tags.split(/\s+/) : Array.isArray(tags) ? tags : []
  const have: string[] = []
  const lack: string[] = []
  for (const item of items) {
    const text = String(item).trim().toLowerCase()
    const name = text.replace(/^[-#]+/, '').trim()
    if (name) (text.startsWith('-') ? lack : have).push(name)
  }
  return { have, lack }
}

export const passesTagFilter = (own: Set<string>, have: string[], lack: string[]) =>
  have.every((t) => own.has(t)) && lack.every((t) => !own.has(t))

/** Python's repr() of a string, as the reference's error texts write it */
export function pyRepr(value: unknown): string {
  if (value === null || value === undefined) return 'None'
  const s = String(value)
  return s.includes("'") && !s.includes('"') ? `"${s}"` : `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

/** YYYY-MM-DD of the user's day */
export const protocolDate = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export const protocolLimit = (value: unknown) => {
  const n = Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(n) && n > 0 ? Math.min(n, PROTOCOL_MAX_LIMIT) : PROTOCOL_DEFAULT_LIMIT
}

/** A result's text: at most PROTOCOL_RESULT_CHARS, " …" where cut */
export const protocolPiece = (text: string) =>
  text.length > PROTOCOL_RESULT_CHARS ? `${text.slice(0, PROTOCOL_RESULT_CHARS).trimEnd()} …` : text

/** The passage around the first match of exact text, as the reference cuts it */
export function protocolAround(text: string, at: number, length: number, around = 300): string {
  const lo = Math.max(0, at - around)
  const hi = Math.min(text.length, at + length + around)
  return (lo ? '… ' : '') + text.slice(lo, hi).trim() + (hi < text.length ? ' …' : '')
}

export const PROTOCOL_NOTHING_FOUND = 'Nothing found. Try other words, the other language, exact text or a tag.'
