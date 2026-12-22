import type { SessionMetaRecord } from '@shared/types'
import { mergeBookMarks, mergeRecentBooks } from '@/packages/reading-data'
import { StorageKey } from '@/storage/StoreStorage'

/**
 * Restoring a backup in three steps, so that a bad file or a failure half-way does not leave a
 * half-changed profile:
 *   1. `prepareImport`  reads and checks the data, writes nothing, and says what would change;
 *   2. `applyImport`    saves what it is about to overwrite (the undo log), then writes: attachments,
 *                       chats, chat settings, copilots and finally the settings, the riskiest part;
 *   3. on any error     the undo log is played back, so the profile is as it was.
 * The same log serves "Undo last import". Two stores are involved (the settings file and the
 * browser database), which no single transaction covers; the log is the guarantee instead.
 */

/** Keys an import may write; anything else in a file is dropped and reported. */
export function isImportableKey(key: string): boolean {
  return (
    key === StorageKey.Settings ||
    key === StorageKey.MyCopilots ||
    key === StorageKey.Notes ||
    key === StorageKey.Tasks ||
    key === StorageKey.BookMarks ||
    key === StorageKey.RecentBooks ||
    key === StorageKey.ChatSessionSettings ||
    key === StorageKey.PictureSessionSettings ||
    (key.startsWith('session:') && key.length > 'session:'.length)
  )
}

export interface ImportPlan {
  settings: boolean
  copilots: boolean
  notes?: boolean
  tasks?: boolean
  /** highlights, bookmarks and opened books: added to the ones here, not in their place */
  reading?: boolean
  chatSettings: boolean
  chats: { newIds: string[]; replacedIds: string[] }
  chatList: SessionMetaRecord[]
  blobs: number
  /** keys in the file that an import never writes */
  dropped: string[]
  /** chats that are not usable and are left out */
  damaged: string[]
}

export interface PreparedImport {
  /** what will be written, key by key */
  writes: Map<string, unknown>
  plan: ImportPlan
}

export class ImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImportError'
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Reads the data without writing anything. Throws ImportError for a file that cannot be a backup. */
export async function prepareImport(
  data: unknown,
  existing: { getAllKeys(): Promise<string[]>; hasChat(id: string): Promise<boolean> },
  blobs = 0
): Promise<PreparedImport> {
  if (!isObject(data)) throw new ImportError('The file does not hold backup data')
  const writes = new Map<string, unknown>()
  const plan: ImportPlan = {
    settings: false,
    copilots: false,
    chatSettings: false,
    chats: { newIds: [], replacedIds: [] },
    chatList: [],
    blobs,
    dropped: [],
    damaged: [],
  }
  const currentKeys = new Set(await existing.getAllKeys())

  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith('__') || key === StorageKey.ConfigVersion) continue
    if (key === StorageKey.ChatSessionsList) {
      if (!Array.isArray(value)) throw new ImportError('The chat list in the file is not a list')
      plan.chatList = value.filter(
        (item): item is SessionMetaRecord => isObject(item) && typeof item.id === 'string' && !!item.id
      )
      continue
    }
    if (!isImportableKey(key)) {
      plan.dropped.push(key)
      continue
    }
    if (key === StorageKey.Settings) {
      if (!isObject(value)) throw new ImportError('The settings in the file are not valid')
      plan.settings = true
    } else if (key === StorageKey.MyCopilots) {
      if (!Array.isArray(value)) throw new ImportError('My Copilots in the file are not valid')
      plan.copilots = true
    } else if (key === StorageKey.Notes) {
      if (!Array.isArray(value)) throw new ImportError('The notes in the file are not valid')
      plan.notes = true
    } else if (key === StorageKey.Tasks) {
      if (!Array.isArray(value)) throw new ImportError('The scheduled tasks in the file are not valid')
      plan.tasks = true
    } else if (key === StorageKey.BookMarks || key === StorageKey.RecentBooks) {
      // an empty profile writes null for a key it has only asked for
      if (value === null) continue
      if (key === StorageKey.BookMarks ? !isObject(value) : !Array.isArray(value)) {
        plan.dropped.push(key)
        continue
      }
      plan.reading = true
    } else if (key === StorageKey.ChatSessionSettings || key === StorageKey.PictureSessionSettings) {
      if (!isObject(value)) {
        plan.dropped.push(key)
        continue
      }
      plan.chatSettings = true
    } else {
      // a chat: it must at least say which chat it is
      const id = key.slice('session:'.length)
      if (!isObject(value) || value.id !== id || !Array.isArray(value.messages)) {
        plan.damaged.push(key)
        continue
      }
      if (currentKeys.has(key) || (await existing.hasChat(id))) plan.chats.replacedIds.push(id)
      else plan.chats.newIds.push(id)
    }
    writes.set(key, value)
  }
  if (writes.size === 0 && plan.chatList.length === 0 && blobs === 0) {
    throw new ImportError('There is nothing to restore in this file')
  }
  return { writes, plan }
}

export interface ImportDeps {
  getAllKeys(): Promise<string[]>
  getItem(key: string): Promise<unknown | null>
  setItem(key: string, value: unknown): Promise<void>
  removeItem(key: string): Promise<void>
  chatMeta: {
    getById(id: string): Promise<SessionMetaRecord | null>
    create(record: SessionMetaRecord): Promise<void>
    delete(id: string): Promise<void>
  }
  /** attachments from the archive into the blob folder (absent for a plain JSON file) */
  importBlobs?(): Promise<void>
  undoBlobs?(): Promise<void>
  saveUndo(json: string): Promise<void>
}

interface UndoLog {
  version: 1
  createdAt: string
  /** value before the import; null when the key did not exist */
  keys: Record<string, { value: unknown } | null>
  /** chat list entries the import added */
  createdChats: string[]
  blobs: boolean
}

/** What is written for a key: highlights and books are added to the ones here, everything else takes their place */
async function restored(key: string, value: unknown, deps: ImportDeps): Promise<unknown> {
  if (key === StorageKey.BookMarks) return mergeBookMarks(await deps.getItem(key), value)
  if (key === StorageKey.RecentBooks) return mergeRecentBooks(await deps.getItem(key), value)
  return value
}

/** Settings go last: if anything before failed, they were never touched. */
function writeOrder(keys: string[]): string[] {
  const rank = (k: string) =>
    k.startsWith('session:') ? 0 : k === StorageKey.Settings ? 3 : k === StorageKey.MyCopilots ? 2 : 1
  return [...keys].sort((a, b) => rank(a) - rank(b))
}

export type ImportOutcome =
  | { ok: true; written: number }
  | { ok: false; error: string; rolledBack: boolean; rollbackErrors: string[] }

async function rollBack(log: UndoLog, deps: ImportDeps): Promise<string[]> {
  const errors: string[] = []
  const attempt = async (what: string, fn: () => Promise<void>) => {
    try {
      await fn()
    } catch (e) {
      errors.push(`${what}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  // settings first when undoing, the mirror image of the writes
  for (const key of writeOrder(Object.keys(log.keys)).reverse()) {
    const before = log.keys[key]
    await attempt(key, () => (before ? deps.setItem(key, before.value) : deps.removeItem(key)))
  }
  for (const id of log.createdChats) await attempt(`chat ${id}`, () => deps.chatMeta.delete(id))
  if (log.blobs && deps.undoBlobs) await attempt('attachments', () => deps.undoBlobs?.() ?? Promise.resolve())
  return errors
}

export async function applyImport(prepared: PreparedImport, deps: ImportDeps): Promise<ImportOutcome> {
  const { writes, plan } = prepared
  const log: UndoLog = {
    version: 1,
    createdAt: new Date().toISOString(),
    keys: {},
    createdChats: [],
    blobs: false,
  }
  const existingKeys = new Set(await deps.getAllKeys())
  for (const key of writes.keys()) {
    log.keys[key] = existingKeys.has(key) ? { value: await deps.getItem(key) } : null
  }
  // no write happens unless the way back is on disk
  try {
    await deps.saveUndo(JSON.stringify(log))
  } catch (e) {
    return {
      ok: false,
      error: `Could not save the undo copy, nothing was changed: ${e instanceof Error ? e.message : String(e)}`,
      rolledBack: true,
      rollbackErrors: [],
    }
  }

  let written = 0
  try {
    if (deps.importBlobs && plan.blobs > 0) {
      log.blobs = true
      await deps.importBlobs()
    }
    for (const key of writeOrder([...writes.keys()])) {
      await deps.setItem(key, await restored(key, writes.get(key), deps))
      written++
    }
    for (const record of plan.chatList) {
      if (!(await deps.chatMeta.getById(record.id))) {
        await deps.chatMeta.create({
          ...record,
          sortOrder: record.sortOrder ?? Date.now(),
          createdAt: record.createdAt ?? Date.now(),
        })
        log.createdChats.push(record.id)
        // keep the log on disk in step with what has been done
        await deps.saveUndo(JSON.stringify(log))
      }
    }
    await deps.saveUndo(JSON.stringify(log))
    return { ok: true, written }
  } catch (e) {
    const rollbackErrors = await rollBack(log, deps)
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
      rolledBack: rollbackErrors.length === 0,
      rollbackErrors,
    }
  }
}

/** The state saved by the last import, or null when there is nothing to undo. */
export function parseUndoLog(json: string | null): UndoLog | null {
  if (!json) return null
  try {
    const log = JSON.parse(json) as UndoLog
    return log?.version === 1 && log.keys && Array.isArray(log.createdChats) ? log : null
  } catch {
    return null
  }
}

export async function undoImport(log: UndoLog, deps: ImportDeps): Promise<string[]> {
  return rollBack(log, deps)
}

export type { UndoLog }
