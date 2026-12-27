import { searchTexts } from '@shared/chat-history'
import type { Note } from '@shared/notes'
import {
  NOTES_PROTOCOL_SYSTEM,
  PROTOCOL_NOTHING_FOUND,
  PROTOCOL_READ,
  PROTOCOL_READ_CHARS,
  PROTOCOL_READ_DESCRIPTION,
  PROTOCOL_READ_PARAMETERS,
  PROTOCOL_SEARCH,
  PROTOCOL_SEARCH_DESCRIPTION,
  PROTOCOL_SEARCH_PARAMETERS,
  parseTagFilter,
  passesTagFilter,
  protocolAround,
  protocolDate,
  protocolFold,
  protocolLimit,
  protocolPiece,
  protocolTags,
  pyJson,
  pyRepr,
} from '@shared/notes-protocol'
import { jsonSchema, tool } from 'ai'

/** The id of a note saved in the app, as the model sees it (a path in the folder never has a colon) */
export const APP_NOTE_PREFIX = 'rebox:'

const titleOf = (text: string) =>
  (text.split('\n').find((line) => line.trim()) ?? '')
    .replace(/^#+\s*/, '')
    .trim()
    .slice(0, 80)

function appNote(n: Note, section: string, text: string, matchedBy: string): Record<string, unknown> {
  return {
    id: `${APP_NOTE_PREFIX}${n.id}`,
    title: titleOf(n.text),
    folder: 'Rebox',
    date: protocolDate(n.updatedAt ?? n.createdAt),
    tags: [...protocolTags(n.text)].sort(),
    section,
    text: protocolPiece(text),
    written_by: ['the user'],
    matched_by: matchedBy,
  }
}

/** The app's own notes for one search_notes call, in the protocol's shape: words, exact text, tags */
export function searchAppNotes(notes: Note[], args: Record<string, unknown>): Record<string, unknown>[] {
  const query = String(args.query ?? '')
  const exact = String(args.exact ?? '').trim()
  const limit = protocolLimit(args.limit)
  const { have, lack } = parseTagFilter(args.tags)
  let pool = notes.filter((n) => passesTagFilter(protocolTags(n.text), have, lack))
  if (exact) {
    const want = protocolFold(exact)
    pool = pool.filter((n) => protocolFold(n.text).includes(want))
    if (!query) {
      return [...pool]
        .sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt))
        .slice(0, limit)
        .map((n) => {
          const hay = protocolFold(n.text)
          const at = hay.indexOf(want)
          return {
            ...appNote(n, '', protocolAround(n.text, at, want.length), 'exact'),
            matches: hay.split(want).length - 1,
          }
        })
    }
  }
  if (query.trim()) {
    return searchTexts(
      pool.map((n) => n.text),
      query,
      limit
    ).map((r) => appNote(pool[r.index], '', pool[r.index].text, 'words'))
  }
  if (have.length || lack.length) {
    return [...pool]
      .sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt))
      .slice(0, limit)
      .map((n) => appNote(n, '', n.text, 'tags'))
  }
  return []
}

/** The folder's answer (JSON text from the main process) with the app's notes added, within the limit */
export function withAppNotes(folderAnswer: string, notes: Note[], args: Record<string, unknown>): string {
  let out: Record<string, unknown>
  try {
    out = JSON.parse(folderAnswer)
  } catch {
    return folderAnswer
  }
  if (out.error || !Array.isArray(out.results)) return folderAnswer
  const own = searchAppNotes(notes, args)
  if (!own.length) return folderAnswer
  const limit = protocolLimit(args.limit)
  const folder = out.results as Record<string, unknown>[]
  // by meaning: the folder's hits first, the app's notes after them; exact text and tags: the newest first
  const merged = String(args.query ?? '').trim()
    ? [...folder, ...own]
    : [...folder, ...own].sort((a, b) => String(b.date).localeCompare(String(a.date)))
  const results = merged.slice(0, limit)
  const answer: Record<string, unknown> = { results }
  if (!results.length) answer.note = PROTOCOL_NOTHING_FOUND
  else if (typeof out.note === 'string' && out.note.startsWith('Searched by words')) answer.note = out.note
  return pyJson(answer)
}

/** read_note for a note saved in the app */
export function readAppNote(notes: Note[], id: string): string {
  const n = notes.find((note) => `${APP_NOTE_PREFIX}${note.id}` === id)
  if (!n) return pyJson({ error: `No note ${pyRepr(id)}: use an id from ${PROTOCOL_SEARCH}.` })
  const out: Record<string, unknown> = {
    id,
    title: titleOf(n.text),
    folder: 'Rebox',
    date: protocolDate(n.updatedAt ?? n.createdAt),
    tags: [...protocolTags(n.text)].sort(),
    written_by: ['the user'],
    text: n.text.slice(0, PROTOCOL_READ_CHARS),
  }
  if (n.text.length > PROTOCOL_READ_CHARS) out.note = 'Cut: the note is longer.'
  return pyJson(out)
}

/**
 * The shared-notes protocol (shared/notes-protocol.ts) as the model's tools: search_notes and read_note, with the
 * protocol's system block, word for word as a "notes" adapter is trained with them. They search the notes folder
 * (the main process answers, as JSON text) and, when given, the notes saved in the app too (ids `rebox:…`, folder
 * "Rebox"): the same two tools, no others. The schemas go as the protocol writes them (not rebuilt from zod).
 */
export function getNotesProtocolToolSet(
  call: (name: string, args: unknown) => Promise<string>,
  getNotes?: () => Promise<Note[]> | Note[]
) {
  return {
    description: `\n\n${NOTES_PROTOCOL_SYSTEM}`,
    tools: {
      [PROTOCOL_SEARCH]: tool({
        description: PROTOCOL_SEARCH_DESCRIPTION,
        inputSchema: jsonSchema<Record<string, unknown>>(PROTOCOL_SEARCH_PARAMETERS as never),
        execute: async (args: Record<string, unknown>) => {
          const answer = await call(PROTOCOL_SEARCH, args)
          return getNotes ? withAppNotes(answer, await getNotes(), args) : answer
        },
      }),
      [PROTOCOL_READ]: tool({
        description: PROTOCOL_READ_DESCRIPTION,
        inputSchema: jsonSchema<{ id: string }>(PROTOCOL_READ_PARAMETERS as never),
        execute: async (args: { id: string }) =>
          getNotes && String(args.id ?? '').startsWith(APP_NOTE_PREFIX)
            ? readAppNote(await getNotes(), String(args.id))
            : call(PROTOCOL_READ, args),
      }),
    },
  }
}
