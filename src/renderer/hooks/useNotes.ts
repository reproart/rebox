import { cleanNotes, makeNote, type Note, type NoteSource, NOTES_MAX } from '@shared/notes'
import { getDefaultStore, useAtom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { useCallback, useMemo } from 'react'
import { v4 as uuidv4 } from 'uuid'
import storage, { StorageKey } from '@/storage'

const notesAtom = atomWithStorage<Note[]>(StorageKey.Notes, [], storage)

/**
 * Saves a text as a note without subscribing to the notes (for a message, which must not redraw whenever a note
 * changes); the notes page and the sidebar see it at once all the same.
 */
export async function saveNote(text: string, source?: NoteSource): Promise<Note | null> {
  const note = makeNote(text, source, uuidv4())
  if (!note) return null
  const store = getDefaultStore()
  const prev = await store.get(notesAtom)
  await store.set(notesAtom, [note, ...cleanNotes(prev)].slice(0, NOTES_MAX))
  return note
}

/** The notes as they are now (for a tool the model uses, which has no component to subscribe from) */
export async function getNotes(): Promise<Note[]> {
  return cleanNotes(await getDefaultStore().get(notesAtom))
}

/** The user's notes (see shared/notes.ts), newest first, kept in the app's storage */
export function useNotes() {
  const [stored, setNotes] = useAtom(notesAtom)
  const notes = useMemo(() => cleanNotes(stored), [stored])

  /** Saves the text as a new note; returns it, or null when the text is empty */
  const add = useCallback(
    async (text: string, source?: NoteSource): Promise<Note | null> => {
      const note = makeNote(text, source, uuidv4())
      if (!note) return null
      await setNotes(async (prev) => [note, ...cleanNotes(await prev)].slice(0, NOTES_MAX))
      return note
    },
    [setNotes]
  )

  const update = useCallback(
    async (id: string, text: string) => {
      const clean = text.replace(/\r\n?/g, '\n').trim()
      if (!clean) return
      await setNotes(async (prev) =>
        cleanNotes(await prev).map((n) => (n.id === id ? { ...n, text: clean, updatedAt: Date.now() } : n))
      )
    },
    [setNotes]
  )

  const remove = useCallback(
    async (id: string) => {
      await setNotes(async (prev) => cleanNotes(await prev).filter((n) => n.id !== id))
    },
    [setNotes]
  )

  return { notes, add, update, remove }
}
