import { type Note, searchNotesForModel } from '@shared/notes'
import type { FolderNoteSearch, FolderNoteWrite } from '@shared/notes-folder'
import { buildPassages, type HighlightAnchor, markdownToPlain } from '@shared/highlight-context'
import { tool } from 'ai'
import { z } from 'zod'

/**
 * The user's notes (see shared/notes.ts) as something the model can look in, when the user turned that on: the
 * passages they chose to keep are the best-curated memory there is, and "what did I save about X" has an answer.
 * Two tools: search (keywords, or a tag) and read one note whole. What the model reads goes to the model provider
 * like any message, which is why it is a setting that is off by default.
 */

export const SEARCH_NOTES_TOOL = 'search_notes'
export const READ_NOTE_TOOL = 'read_note'
export const CREATE_NOTE_TOOL = 'create_note'
export const EDIT_NOTE_TOOL = 'edit_note'
export const NOTE_HIGHLIGHTS_TOOL = 'get_note_highlights'
/** the id of a note that is a file of the notes folder: `file:` and the path inside the folder */
export const FOLDER_NOTE_PREFIX = 'file:'
/** a note read for the model is cut here */
const FOLDER_NOTE_READ_CHARS = 30_000

/**
 * The notes folder (see shared/notes-folder.ts) for the model: the files of a folder the user chose, searched by
 * meaning and words, read whole, and, each time with the user's yes, made and changed.
 */
export interface FolderNotesAccess {
  search: (query: string, tag: string | undefined, limit: number) => Promise<FolderNoteSearch>
  read: (path: string) => Promise<{ text: string; mtimeMs: number }>
  create: (text: string) => Promise<string>
  write: (path: string, text: string, expectedMtimeMs: number) => Promise<FolderNoteWrite>
  /** asks the user (a dialog with the whole text); true when they agree */
  confirm: (change: { action: 'create' | 'edit'; file: string; text: string }, signal?: AbortSignal) => Promise<boolean>
  /** the reader's highlights of the documents (when the reader lets the model see them): which documents have some, and the highlights of one */
  highlights?: {
    list: () => { path: string; count: number }[]
    get: (path: string) => HighlightAnchor[]
  }
  /** false for a message that nobody watches (Telegram, a task, the API): the model only reads then */
  canWrite: boolean
  /** the folder's name, for the model */
  folderName: string
}

const FOLDER_INSTRUCTION = (name: string, canWrite: boolean) => `

The user also keeps notes as files in a folder ("${name}", for example an iA Writer library): ${SEARCH_NOTES_TOOL} looks in them too, by meaning and by words (their ids start with ${FOLDER_NOTE_PREFIX}); ${READ_NOTE_TOOL} reads one whole.${
  canWrite
    ? ` ${CREATE_NOTE_TOOL} writes a new file and ${EDIT_NOTE_TOOL} replaces the text of an existing one; the user is asked each time and sees the whole text. Before editing, read the note and send its whole new text, changing only what was asked; never remove what the user wrote. Never create or edit a note the user did not ask for.`
    : ''
} Say which file you read${canWrite ? ' or wrote' : ''}.`

const HIGHLIGHTS_INSTRUCTION = ` The user also highlights words in the files of the notes folder while reading them: ${NOTE_HIGHLIGHTS_TOOL} lists the files that have highlights, and for one file gives the highlights with the text around them and the notes the user wrote on them. They show what matters to this reader: use them to understand a question about a document and to see the whole picture, not to retell them all.`

export function getNotesToolSet(getNotes: () => Promise<Note[]> | Note[], folder?: FolderNotesAccess) {
  const description = `

## The user's notes
The user keeps notes (the app calls them fragments): passages of conversations and answers that they chose to save. When they refer to what they saved ("my notes", "my fragments", "I noted that", "the one I saved about …") or ask you to recall something they kept, look it up with ${SEARCH_NOTES_TOOL} (keywords, or a tag written like #work) and read a whole note with ${READ_NOTE_TOOL}. A note is something the user wanted to keep, but it is a quote of an earlier answer and may be out of date. Do not search the notes for questions that do not point to them.${folder ? FOLDER_INSTRUCTION(folder.folderName, folder.canWrite) : ''}${folder?.highlights ? HIGHLIGHTS_INSTRUCTION : ''}`

  return {
    description,
    tools: {
      [SEARCH_NOTES_TOOL]: tool({
        description:
          "Search the user's saved notes by keywords, or list those with a tag. Returns the id, date, tags, the chat it came from and a snippet for each; then read a whole note with read_note.",
        inputSchema: z.object({
          query: z
            .string()
            .optional()
            .describe('Keywords, in the language of the notes; empty with a tag lists the newest'),
          tag: z.string().optional().describe('Only notes with this tag, without the #'),
          limit: z.number().int().min(1).max(20).optional().describe('Maximum number of results, default 8'),
          where: z
            .enum(['all', 'rebox', 'folder'])
            .optional()
            .describe("'rebox' the notes saved in Rebox, 'folder' the files of the notes folder; default all"),
        }),
        execute: async ({
          query,
          tag,
          limit,
          where,
        }: {
          query?: string
          tag?: string
          limit?: number
          where?: 'all' | 'rebox' | 'folder'
        }) => {
          const notes = where === 'folder' ? [] : await getNotes()
          const results: object[] =
            notes.length > 0 ? searchNotesForModel(notes, query ?? '', { limit: limit ?? 8, tag }) : []
          let folderNote: string | undefined
          if (folder && where !== 'rebox') {
            try {
              const found = await folder.search(query ?? '', tag, limit ?? 8)
              for (const r of found.results) {
                results.push({
                  id: `${FOLDER_NOTE_PREFIX}${r.note.id}`,
                  source: 'folder',
                  name: r.note.name,
                  date: new Date(r.note.mtimeMs).toISOString().slice(0, 10),
                  tags: r.note.tags,
                  ...(r.section ? { section: r.section } : {}),
                  snippet: r.snippet.slice(0, 400),
                  matchedBy: r.matchedBy,
                })
              }
              if (found.mode === 'words')
                folderNote = 'The folder was searched by words only (the embedding model is not installed).'
            } catch (e) {
              folderNote = `The notes folder could not be searched: ${e instanceof Error ? e.message : String(e)}`
            }
          }
          if (results.length === 0) {
            if (notes.length === 0 && !folder) return { results, note: 'The user has no saved notes.' }
            return {
              results,
              note: folderNote ?? 'Nothing found. Try other words or word forms, or fewer words, or a tag.',
            }
          }
          return folderNote ? { results, note: folderNote } : { results }
        },
      }),
      [READ_NOTE_TOOL]: tool({
        description: 'Read one saved note of the user in full, by the id from search_notes.',
        inputSchema: z.object({ id: z.string().describe('The note id from a search_notes result') }),
        execute: async ({ id }: { id: string }) => {
          if (folder && id.startsWith(FOLDER_NOTE_PREFIX)) {
            try {
              const { text } = await folder.read(id.slice(FOLDER_NOTE_PREFIX.length))
              return `Note file ${id.slice(FOLDER_NOTE_PREFIX.length)}:\n\n${text.slice(0, FOLDER_NOTE_READ_CHARS)}${text.length > FOLDER_NOTE_READ_CHARS ? '\n\n[cut: the note is longer]' : ''}`
            } catch (e) {
              return `The note could not be read: ${e instanceof Error ? e.message : String(e)}`
            }
          }
          const note = (await getNotes()).find((n) => n.id === id)
          if (!note) return 'No such note. Use the id from a search_notes result.'
          const from = note.source?.sessionName ? `, from the chat "${note.source.sessionName}"` : ''
          return `Note of ${new Date(note.createdAt).toISOString().slice(0, 10)}${from}:\n\n${note.text}`
        },
      }),
      ...(folder?.highlights
        ? {
            [NOTE_HIGHLIGHTS_TOOL]: tool({
              description:
                "The words the user highlighted in the files of the notes folder. Without an id: the files that have highlights (id and how many). With an id (file:…): that file's highlights, each with the text around it (the highlighted words are between [[ and ]]; near ones come as one passage) and the user's own notes on them.",
              inputSchema: z.object({
                id: z
                  .string()
                  .optional()
                  .describe('The note id (starting with file:); empty lists the files that have highlights'),
                context_chars: z
                  .number()
                  .int()
                  .min(100)
                  .max(2000)
                  .optional()
                  .describe('How much text to give before and after each highlight, default 600'),
              }),
              execute: async ({ id, context_chars }: { id?: string; context_chars?: number }) => {
                const access = folder.highlights
                if (!access) return { error: 'The user does not let you see their highlights.' }
                if (!id) {
                  const files = access.list()
                  return files.length
                    ? { files: files.map((f) => ({ id: `${FOLDER_NOTE_PREFIX}${f.path}`, highlights: f.count })) }
                    : { files: [], note: 'The user has not highlighted anything in the notes folder.' }
                }
                if (!id.startsWith(FOLDER_NOTE_PREFIX))
                  return { error: 'Only the files of the notes folder have highlights.' }
                const path = id.slice(FOLDER_NOTE_PREFIX.length)
                const anchors = access.get(path)
                if (anchors.length === 0)
                  return { id, highlights: [], note: 'The user has not highlighted anything in this file.' }
                try {
                  const { text } = await folder.read(path)
                  const { passages, lost } = buildPassages(markdownToPlain(text), anchors, context_chars ?? 600)
                  return {
                    id,
                    totalHighlights: anchors.length,
                    passages: passages.map((p) => ({ text: p.text, ...(p.notes.length ? { notes: p.notes } : {}) })),
                    ...(lost ? { notFoundAnymore: lost } : {}),
                  }
                } catch (e) {
                  return { error: e instanceof Error ? e.message : String(e) }
                }
              },
            }),
          }
        : {}),
      ...(folder?.canWrite
        ? {
            [CREATE_NOTE_TOOL]: tool({
              description:
                "Write a new note as a file in the user's notes folder (Markdown; the file is named after the first line). The user is asked first. Returns the id.",
              inputSchema: z.object({ text: z.string().min(1).max(50_000).describe('The whole text of the note') }),
              execute: async ({ text }: { text: string }, options?: { abortSignal?: AbortSignal }) => {
                if (!(await folder.confirm({ action: 'create', file: '(new file)', text }, options?.abortSignal))) {
                  return { error: 'The user did not allow this note to be written. Do not retry it.' }
                }
                try {
                  return { id: `${FOLDER_NOTE_PREFIX}${await folder.create(text)}` }
                } catch (e) {
                  return { error: e instanceof Error ? e.message : String(e) }
                }
              },
            }),
            [EDIT_NOTE_TOOL]: tool({
              description:
                "Replace the text of an existing note file of the user's notes folder, by its id from search_notes. Read the note first and send its whole new text. The user is asked first.",
              inputSchema: z.object({
                id: z.string().describe('The note id (starting with file:) from search_notes'),
                text: z.string().min(1).max(50_000).describe('The whole new text of the note'),
              }),
              execute: async ({ id, text }: { id: string; text: string }, options?: { abortSignal?: AbortSignal }) => {
                if (!id.startsWith(FOLDER_NOTE_PREFIX))
                  return { error: 'Only the files of the notes folder can be edited.' }
                const file = id.slice(FOLDER_NOTE_PREFIX.length)
                try {
                  const current = await folder.read(file)
                  if (!(await folder.confirm({ action: 'edit', file, text }, options?.abortSignal))) {
                    return { error: 'The user did not allow this change. Do not retry it.' }
                  }
                  // the file is checked against the time it had when it was read: a change made meanwhile is not lost
                  const res = await folder.write(file, text, current.mtimeMs)
                  if (!res.ok) return { error: 'The note was changed meanwhile. Read it again and redo the edit.' }
                  return { id, saved: true }
                } catch (e) {
                  return { error: e instanceof Error ? e.message : String(e) }
                }
              },
            }),
          }
        : {}),
    },
  }
}
