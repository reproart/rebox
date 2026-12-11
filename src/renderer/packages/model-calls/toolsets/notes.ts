import { type Note, searchNotesForModel } from '@shared/notes'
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

export function getNotesToolSet(getNotes: () => Promise<Note[]> | Note[]) {
  const description = `

## The user's notes
The user keeps notes: passages of conversations and answers that they chose to save. When they refer to what they saved ("my notes", "I noted that", "the one I saved about …") or ask you to recall something they kept, look it up with ${SEARCH_NOTES_TOOL} (keywords, or a tag written like #work) and read a whole note with ${READ_NOTE_TOOL}. A note is something the user wanted to keep, but it is a quote of an earlier answer and may be out of date. Do not search the notes for questions that do not point to them.`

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
        }),
        execute: async ({ query, tag, limit }: { query?: string; tag?: string; limit?: number }) => {
          const notes = await getNotes()
          if (notes.length === 0) return { results: [], note: 'The user has no saved notes.' }
          const results = searchNotesForModel(notes, query ?? '', { limit: limit ?? 8, tag })
          if (results.length === 0) {
            return { results, note: 'Nothing found. Try other words or word forms, or fewer words, or a tag.' }
          }
          return { results }
        },
      }),
      [READ_NOTE_TOOL]: tool({
        description: 'Read one saved note of the user in full, by the id from search_notes.',
        inputSchema: z.object({ id: z.string().describe('The note id from a search_notes result') }),
        execute: async ({ id }: { id: string }) => {
          const note = (await getNotes()).find((n) => n.id === id)
          if (!note) return 'No such note. Use the id from a search_notes result.'
          const from = note.source?.sessionName ? `, from the chat "${note.source.sessionName}"` : ''
          return `Note of ${new Date(note.createdAt).toISOString().slice(0, 10)}${from}:\n\n${note.text}`
        },
      }),
    },
  }
}
