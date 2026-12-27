import { readFile, stat } from 'node:fs/promises'
import {
  PROTOCOL_MAX_LIMIT,
  PROTOCOL_NOTHING_FOUND,
  PROTOCOL_READ,
  PROTOCOL_READ_CHARS,
  PROTOCOL_RESULT_CHARS,
  PROTOCOL_SEARCH,
  parseTagFilter,
  passesTagFilter,
  protocolAround,
  protocolDate,
  protocolFold,
  protocolLimit,
  protocolNfc,
  protocolPiece,
  protocolTags,
  pyJson,
  pyRepr,
} from '../shared/notes-protocol'
import { type AnnotatedNote, splitAnnotations, writersOf } from './note-annotations'
import type { NotesFolder } from './notes-folder'
import type { NotesSearchIndex } from './notes-semantic'

/**
 * The answers of the shared-notes protocol's tools (see shared/notes-protocol.ts) over the notes folder: what
 * search_notes and read_note return, in the shape and the words a "notes" adapter was trained on (gb10-repo,
 * native/train/notes/library.py is the reference, PROTOCOL.md the description). The search by meaning and words is
 * the notes folder's own (notes-semantic.ts), exact text and tags are read from the files.
 */

const MAX_NOTE_BYTES = 2 * 1024 * 1024
const HEADING = /^#{1,6}[ \t]+(.+?)[ \t#]*$/

const nfc = protocolNfc
const fold = protocolFold
const parseFilter = parseTagFilter
const passes = passesTagFilter
const localDate = protocolDate
const clampLimit = protocolLimit

interface Loaded {
  /** the folder's own id (the file's path inside it) */
  id: string
  /** the id the model sees: NFC (macOS often writes names decomposed) */
  shown: string
  mtimeMs: number
  note: AnnotatedNote
  tags: Set<string>
}

async function load(file: { abs: string; id: string }): Promise<Loaded | null> {
  try {
    const st = await stat(file.abs)
    if (!st.isFile() || st.size > MAX_NOTE_BYTES) return null
    const note = splitAnnotations((await readFile(file.abs, 'utf8')).replace(/\r\n/g, '\n'))
    // NFC keeps the count of characters people see, so the authors' ranges still fit
    note.text = nfc(note.text)
    return { id: file.id, shown: nfc(file.id), mtimeMs: st.mtimeMs, note, tags: protocolTags(note.text) }
  } catch {
    return null
  }
}

function result(
  l: Loaded,
  section: string,
  text: string,
  matchedBy: string,
  relevance?: number | null
): Record<string, unknown> {
  const piece = protocolPiece(text)
  const name = l.shown.slice(l.shown.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  const out: Record<string, unknown> = {
    id: l.shown,
    title: dot > 0 ? name.slice(0, dot) : name,
    folder: l.shown.includes('/') ? l.shown.slice(0, l.shown.lastIndexOf('/')) : '',
    date: localDate(l.mtimeMs),
    tags: [...l.tags].sort(),
    section,
    text: piece,
    written_by: writersOf(l.note, piece),
    matched_by: matchedBy,
  }
  if (relevance !== undefined && relevance !== null) out.relevance = Math.round(relevance * 1000) / 1000
  return out
}

async function allNotes(folder: NotesFolder): Promise<Loaded[]> {
  const { files } = await folder.scanFiles()
  const loaded = await Promise.all(files.map(load))
  return loaded.filter((l): l is Loaded => l !== null)
}

async function exact(
  folder: NotesFolder,
  needle: string,
  tags: unknown,
  limit: number
): Promise<Record<string, unknown>[]> {
  const { have, lack } = parseFilter(tags)
  const want = fold(needle.trim())
  if (!want) return []
  const found: { l: Loaded; at: number; count: number }[] = []
  for (const l of await allNotes(folder)) {
    if ((have.length || lack.length) && !passes(l.tags, have, lack)) continue
    const hay = fold(l.note.text)
    const at = hay.indexOf(want)
    const name = fold(l.shown.slice(l.shown.lastIndexOf('/') + 1))
    if (at < 0 && !name.includes(want)) continue
    found.push({ l, at: Math.max(at, 0), count: hay.split(want).length - 1 })
  }
  found.sort((a, b) => b.l.mtimeMs - a.l.mtimeMs)
  return found.slice(0, limit).map(({ l, at, count }) => {
    const text = l.note.text
    const piece = protocolAround(text, at, want.length)
    let section = ''
    for (const line of text.slice(0, at).split('\n')) {
      const m = HEADING.exec(line)
      if (m) section = m[1].trim()
    }
    return { ...result(l, section, piece, 'exact'), matches: count }
  })
}

async function byTags(folder: NotesFolder, tags: unknown, limit: number) {
  const { have, lack } = parseFilter(tags)
  return (await allNotes(folder))
    .filter((l) => passes(l.tags, have, lack))
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, limit)
    .map((l) => result(l, '', l.note.text, 'tags'))
}

async function query(
  folder: NotesFolder,
  index: NotesSearchIndex,
  text: string,
  tags: unknown,
  limit: number,
  only?: Set<string>
): Promise<{ results: Record<string, unknown>[]; mode: 'meaning' | 'words' }> {
  const { have, lack } = parseFilter(tags)
  let allowed = only
  if (have.length || lack.length) {
    const tagged = new Set((await allNotes(folder)).filter((l) => passes(l.tags, have, lack)).map((l) => l.id))
    allowed = allowed ? new Set([...allowed].filter((id) => tagged.has(id))) : tagged
  }
  const { hits, mode } = await index.search(text, { limit, only: allowed, budget: PROTOCOL_RESULT_CHARS })
  const results: Record<string, unknown>[] = []
  for (const hit of hits.slice(0, limit)) {
    const abs = await folder.resolve(hit.id).catch(() => null)
    const l = abs ? await load({ abs, id: hit.id }) : null
    if (l) results.push(result(l, hit.section, nfc(hit.text), hit.matchedBy, hit.relevance))
  }
  return { results, mode }
}

/** A note by the id the model was given, or by its title / file name when that names exactly one */
async function locate(folder: NotesFolder, ref: string): Promise<Loaded | null> {
  const want = nfc(ref.trim().replace(/^\/+|\/+$/g, ''))
  if (!want) return null
  const notes = await allNotes(folder)
  const byId = notes.find((l) => l.shown === want || l.id === want)
  if (byId) return byId
  const same = notes.filter((l) => {
    const name = l.shown.slice(l.shown.lastIndexOf('/') + 1)
    const dot = name.lastIndexOf('.')
    return fold(name) === fold(want) || fold(dot > 0 ? name.slice(0, dot) : name) === fold(want)
  })
  return same.length === 1 ? same[0] : null
}

/** The answer of one protocol tool, as the model sees it (JSON text) */
export async function notesProtocolCall(
  folder: NotesFolder,
  index: NotesSearchIndex,
  name: string,
  rawArgs: unknown
): Promise<string> {
  const args = rawArgs && typeof rawArgs === 'object' ? (rawArgs as Record<string, unknown>) : {}
  if (name === PROTOCOL_SEARCH) {
    const q = String(args.query ?? '')
    const ex = String(args.exact ?? '')
    const tags = args.tags
    const limit = clampLimit(args.limit)
    let results: Record<string, unknown>[]
    let mode: 'meaning' | 'words' = 'meaning'
    try {
      if (ex && q) {
        const only = new Set((await exact(folder, ex, tags, PROTOCOL_MAX_LIMIT)).map((r) => String(r.id)))
        const ids = new Set((await allNotes(folder)).filter((l) => only.has(l.shown)).map((l) => l.id))
        ;({ results, mode } = await query(folder, index, q, tags, limit, ids))
      } else if (ex) {
        results = await exact(folder, ex, tags, limit)
      } else if (q) {
        ;({ results, mode } = await query(folder, index, q, tags, limit))
      } else if (tags && (!Array.isArray(tags) || tags.length)) {
        results = await byTags(folder, tags, limit)
      } else {
        return pyJson({ error: 'Give query, exact or tags.' })
      }
    } catch (e) {
      return pyJson({ error: `The notes could not be searched: ${e instanceof Error ? e.message : String(e)}` })
    }
    const out: Record<string, unknown> = { results }
    if (!results.length) out.note = PROTOCOL_NOTHING_FOUND
    else if (q && mode === 'words') out.note = 'Searched by words only (the embedding model is not installed).'
    return pyJson(out)
  }
  if (name === PROTOCOL_READ) {
    const l = await locate(folder, String(args.id ?? ''))
    if (!l) return pyJson({ error: `No note ${pyRepr(args.id)}: use an id from ${PROTOCOL_SEARCH}.` })
    const text = l.note.text
    const out: Record<string, unknown> = {
      id: l.shown,
      title: result(l, '', '', '').title,
      folder: l.shown.includes('/') ? l.shown.slice(0, l.shown.lastIndexOf('/')) : '',
      date: localDate(l.mtimeMs),
      tags: [...l.tags].sort(),
      written_by: writersOf(l.note, text),
      text: text.slice(0, PROTOCOL_READ_CHARS),
    }
    if (text.length > PROTOCOL_READ_CHARS) out.note = 'Cut: the note is longer.'
    return pyJson(out)
  }
  return pyJson({ error: `Unknown tool ${pyRepr(name)}.` })
}

export { protocolTags }
