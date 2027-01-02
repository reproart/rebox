import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { dialog, ipcMain, shell } from 'electron'
import { appendNoteLink } from '../shared/note-links'
import type {
  FolderNote,
  FolderNoteSearch,
  FolderNoteWrite,
  NotesFolderStatus,
  RelatedNotes,
} from '../shared/notes-folder'
import { extractTags } from '../shared/tags'
import { getLocalEncoder } from './local-embeddings'
import { NotesFolder } from './notes-folder'
import { notesProtocolCall } from './notes-protocol'
import { NotesSearchIndex } from './notes-semantic'
import { getSettings } from './store-node'

/** The folder chosen in the settings, or null (read on every call: the setting may change any time) */
function current(): NotesFolder | null {
  const folder = getSettings().notesFolder
  return typeof folder === 'string' && folder.trim() ? new NotesFolder(folder) : null
}

const need = (): NotesFolder => {
  const folder = current()
  if (!folder) throw new Error('No notes folder is chosen')
  return folder
}

let index: { root: string; value: NotesSearchIndex } | null = null
function searchIndex(folder: NotesFolder): NotesSearchIndex {
  if (!index || index.root !== folder.root)
    index = { root: folder.root, value: new NotesSearchIndex(folder, getLocalEncoder, extractTags) }
  return index.value
}

async function searchNotes(query: string, tags: string[], limit: number): Promise<FolderNoteSearch> {
  const folder = need()
  const { hits, mode } = await searchIndex(folder).search(query, { tags, limit: Math.min(Math.max(limit, 1), 50) })
  const results: FolderNoteSearch['results'] = []
  const seen = new Set<string>()
  for (const hit of hits) {
    if (seen.has(hit.id)) continue
    seen.add(hit.id)
    const note = await folder.entryById(hit.id)
    if (!note) continue
    results.push({
      note,
      section: hit.section,
      snippet: hit.text.replace(/\s+/g, ' ').slice(0, 600),
      relevance: hit.relevance,
      matchedBy: hit.matchedBy,
    })
  }
  return { results, mode }
}

/** More links than this are not shown: a note that lists all the others has no near ones */
const MAX_LINKS = 30

async function relatedNotes(id: string): Promise<RelatedNotes | null> {
  const folder = need()
  const found = await searchIndex(folder).related(id)
  if (!found) return null
  const entries = async (ids: string[]) =>
    (await Promise.all(ids.map((other) => folder.entryById(other)))).filter((n): n is FolderNote => n !== null)
  const from = found.linkedFrom.slice(0, MAX_LINKS)
  const sources = await entries(from.map((l) => l.id))
  return {
    linksTo: await entries(found.linksTo.slice(0, MAX_LINKS)),
    linkedFrom: sources.map((note) => ({ note, text: from.find((l) => l.id === note.id)?.text ?? '' })),
    similar: found.similar && (await entries(found.similar)),
    names: found.names,
  }
}

/** Writes a link to the note `to` at the end of the note `id`; refused when the file is changed meanwhile */
async function linkNotes(id: string, to: string): Promise<FolderNoteWrite> {
  const folder = need()
  await folder.resolve(to)
  const link = await searchIndex(folder).linkText(to, id)
  const { text, mtimeMs } = await folder.read(id)
  return folder.write(id, appendNoteLink(text, link), mtimeMs)
}

/** iA Writer when it is there (macOS), the system's own program for the file otherwise */
async function openNote(abs: string): Promise<void> {
  if (process.platform === 'darwin') {
    const opened = await new Promise<boolean>((resolve) =>
      execFile('open', ['-a', 'iA Writer', abs], (error) => resolve(!error))
    )
    if (opened) return
  }
  const error = await shell.openPath(abs)
  if (error) throw new Error(error)
}

export function registerNotesFolderHandlers() {
  ipcMain.handle('notes-folder:choose', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
      title: 'Notes folder',
    })
    return result.canceled || result.filePaths.length === 0
      ? { canceled: true }
      : { canceled: false, path: result.filePaths[0] }
  })
  ipcMain.handle('notes-folder:status', async (): Promise<NotesFolderStatus> => {
    const folder = current()
    if (!folder) return { configured: false }
    const exists = await stat(folder.root).then(
      (s) => s.isDirectory(),
      () => false
    )
    return { configured: true, folder: folder.root, exists }
  })
  ipcMain.handle('notes-folder:list', (_e, query: unknown, tags: unknown) =>
    need().list(
      typeof query === 'string' ? query : '',
      Array.isArray(tags) ? tags.filter((t): t is string => typeof t === 'string') : []
    )
  )
  ipcMain.handle('notes-folder:search', (_e, query: unknown, tags: unknown, limit: unknown) =>
    searchNotes(
      typeof query === 'string' ? query : '',
      Array.isArray(tags) ? tags.filter((t): t is string => typeof t === 'string') : [],
      typeof limit === 'number' ? limit : 8
    )
  )
  // the shared-notes protocol's tools (search_notes, read_note), answered as JSON text: see notes-protocol.ts
  ipcMain.handle('notes-folder:protocol', (_e, name: unknown, args: unknown) => {
    const folder = need()
    return notesProtocolCall(folder, searchIndex(folder), String(name ?? ''), args)
  })
  ipcMain.handle('notes-folder:entry', (_e, id: unknown) => need().entryById(String(id ?? '')))
  ipcMain.handle('notes-folder:related', (_e, id: unknown) => relatedNotes(String(id ?? '')))
  ipcMain.handle('notes-folder:link', (_e, id: unknown, to: unknown) => linkNotes(String(id ?? ''), String(to ?? '')))
  ipcMain.handle('notes-folder:rename', (_e, id: unknown, name: unknown) => need().rename(id, name))
  ipcMain.handle('notes-folder:read', (_e, id: unknown) => need().read(id))
  ipcMain.handle('notes-folder:write', (_e, id: unknown, text: unknown, expected: unknown) => {
    if (typeof text !== 'string') throw new Error('No text')
    return need().write(id, text, typeof expected === 'number' ? expected : undefined)
  })
  ipcMain.handle('notes-folder:create', (_e, text: unknown, folder: unknown, name: unknown) => {
    if (typeof text !== 'string' || !text.trim()) throw new Error('No text')
    return need().create(text, typeof folder === 'string' ? folder : '', typeof name === 'string' ? name : '')
  })
  ipcMain.handle('notes-folder:remove', (_e, id: unknown) => need().remove(id, (abs) => shell.trashItem(abs)))
  ipcMain.handle('notes-folder:open', async (_e, id: unknown) => openNote(await need().resolve(id)))
  ipcMain.handle('notes-folder:reveal', async (_e, id: unknown) => shell.showItemInFolder(await need().resolve(id)))
}
