import type { NoteSource } from '@shared/notes'
import type {
  FolderNote,
  FolderNoteList,
  FolderNoteSearch,
  FolderNoteWrite,
  NotesFolderStatus,
  RelatedNotes,
} from '@shared/notes-folder'
import type { FolderNotesAccess } from '@/packages/model-calls/toolsets/notes'
import { requestToolApproval } from '@/packages/mcp/approval'
import platform from '@/platform'
import { settingsStore } from '@/stores/settingsStore'
import { uiStore } from '@/stores/uiStore'
import { documentMarksKey } from '@shared/highlight-context'
import { saveNote } from '@/hooks/useNotes'
import { askAboutNotesOnce } from '@/packages/notes-access'

const call = <T>(channel: string, ...args: unknown[]) => window.electronAPI.invoke(channel, ...args) as Promise<T>

/** The notes in a chosen folder (desktop only; see main/notes-folder.ts) */
export const notesFolder = {
  choose: () => call<{ canceled: true } | { canceled: false; path: string }>('notes-folder:choose'),
  status: () => call<NotesFolderStatus>('notes-folder:status'),
  list: (query: string, tags: string[]) => call<FolderNoteList>('notes-folder:list', query, tags),
  search: (query: string, tags: string[], limit = 8) =>
    call<FolderNoteSearch>('notes-folder:search', query, tags, limit),
  /** one tool of the shared-notes protocol (shared/notes-protocol.ts): its answer as the model sees it */
  protocol: (name: string, args: unknown) => call<string>('notes-folder:protocol', name, args),
  /** the note as the list has it; null when it is gone */
  entry: (id: string) => call<FolderNote | null>('notes-folder:entry', id),
  related: (id: string) => call<RelatedNotes | null>('notes-folder:related', id),
  /** writes a link to the note `to` at the end of the note `id` */
  link: (id: string, to: string) => call<FolderNoteWrite>('notes-folder:link', id, to),
  rename: (id: string, name: string) => call<string>('notes-folder:rename', id, name),
  read: (id: string) => call<{ text: string; mtimeMs: number }>('notes-folder:read', id),
  write: (id: string, text: string, expectedMtimeMs?: number) =>
    call<FolderNoteWrite>('notes-folder:write', id, text, expectedMtimeMs),
  create: (text: string, folder = '', fileBase = '') => call<string>('notes-folder:create', text, folder, fileBase),
  remove: (id: string) => call<void>('notes-folder:remove', id),
  open: (id: string) => call<void>('notes-folder:open', id),
  reveal: (id: string) => call<void>('notes-folder:reveal', id),
}

/**
 * The shared-notes protocol's tools over the notes folder (shared/notes-protocol.ts), when the user turned it on with
 * the notes for the model, in the desktop app with a notes folder chosen; otherwise undefined (the usual notes tools)
 */
export function notesProtocolFor(settings: {
  notesForModel?: boolean
  notesProtocol?: boolean
  notesFolder?: string
}): ((name: string, args: unknown) => Promise<string>) | undefined {
  if (platform.type !== 'desktop' || settings.notesForModel !== true || settings.notesProtocol !== true)
    return undefined
  if (!settings.notesFolder?.trim()) return undefined
  return (name, args) => notesFolder.protocol(name, args)
}

/** The folder is chosen and the page shows it (the notes page's switch is on the folder) */
export function folderIsActive(): boolean {
  return (
    platform.type === 'desktop' &&
    !!settingsStore.getState().notesFolder?.trim() &&
    uiStore.getState().notesSource === 'folder'
  )
}

/** A notes folder is chosen (and this is the desktop app, where it works) */
export function hasNotesFolder(): boolean {
  return platform.type === 'desktop' && !!settingsStore.getState().notesFolder?.trim()
}

/** Saves a file into the notes folder under `fileBase` (a taken name gets "-2", "-3"…). Returns the file's id. */
export function saveFileToNotesFolder(content: string, fileBase: string): Promise<string> {
  return notesFolder.create(content, '', fileBase)
}

/**
 * "Save to notes" from a chat: the text goes where the notes page was last looking, the app's own notes unless
 * the folder is open there. Returns whether something was saved.
 */
export async function saveNoteToCurrentSource(text: string, source?: NoteSource): Promise<boolean> {
  if (folderIsActive() && text.trim()) {
    await notesFolder.create(text.replace(/\r\n?/g, '\n').trim())
    askAboutNotesOnce()
    return true
  }
  const saved = !!(await saveNote(text, source))
  if (saved) askAboutNotesOnce()
  return saved
}

/**
 * The notes folder as the model sees it (see toolsets/notes.ts), or undefined when none is chosen (or this is not the
 * desktop app). Changes are asked about each time: the dialog shows the file and the whole text.
 */
export function folderNotesAccess(canWrite = true): FolderNotesAccess | undefined {
  const folder = platform.type === 'desktop' ? settingsStore.getState().notesFolder?.trim() : ''
  if (!folder) return undefined
  return {
    canWrite,
    folderName:
      folder
        .replace(/[\\/]+$/, '')
        .split(/[\\/]/)
        .pop() || folder,
    search: async (query, tag, limit) => {
      if (!query.trim()) {
        // no words: the newest notes (of the tag)
        const list = await notesFolder.list('', tag ? [tag] : [])
        return {
          mode: 'words',
          results: list.notes.slice(0, limit).map((note) => ({
            note,
            section: '',
            snippet: note.preview.replace(/\s+/g, ' '),
            relevance: null,
            matchedBy: 'words' as const,
          })),
        }
      }
      return notesFolder.search(query, tag ? [tag] : [], limit)
    },
    // the reader's highlights, when they let the model see them (Settings → Chat)
    ...(settingsStore.getState().highlightsForModel === true
      ? {
          highlights: {
            list: () => {
              const prefix = documentMarksKey(folder, '')
              return Object.entries(uiStore.getState().bookMarks)
                .filter(([key, marks]) => key.startsWith(prefix) && marks.highlights.length > 0)
                .map(([key, marks]) => ({ path: key.slice(prefix.length), count: marks.highlights.length }))
            },
            get: (path: string) => uiStore.getState().bookMarks[documentMarksKey(folder, path)]?.highlights ?? [],
          },
        }
      : {}),
    read: (path) => notesFolder.read(path),
    create: (text) => notesFolder.create(text.replace(/\r\n?/g, '\n').trim()),
    write: (path, text, expected) => notesFolder.write(path, text, expected),
    confirm: async (change, signal) =>
      (await requestToolApproval({
        serverId: 'notes-folder',
        serverName: 'Notes folder',
        toolName: change.action === 'create' ? 'create_note' : 'edit_note',
        toolTitle: change.action === 'create' ? 'Write a new note file' : 'Replace the text of a note file',
        args: { file: change.file, text: change.text },
        readOnly: false,
        noAlways: true,
        abortSignal: signal,
      })) === 'allow',
  }
}
