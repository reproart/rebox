/**
 * The shared-notes protocol (notes-protocol/1): the tools and the system block a client gives the model for the user's
 * notes library, exactly as a "notes" adapter is trained with them (gb10-repo, native/train/notes: protocol.py and
 * PROTOCOL.md). Hermes speaks it too, so one adapter serves both clients. Keep these texts identical to protocol.py:
 * a model trained on them reads them word for word.
 *
 * Read-only: search and read the files of the notes folder. Rebox's own notes (snippets saved in the app) and writing
 * notes are not part of it.
 */

export const NOTES_PROTOCOL_VERSION = 'notes-protocol/1'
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
  'note an answer comes from; when the notes do not have it, say so instead of guessing.'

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
