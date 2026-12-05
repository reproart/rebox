import platform from '@/platform'
import storage from '@/storage'
import { getMetaStorage } from '@/stores/chatStore'
import type { ArchiveBridge } from './export'
import type { ImportDeps } from './import'

/** Connects the backup logic to the desktop app: the main process's archive IPC and the page's storage. */

export function getArchiveBridge(): ArchiveBridge | null {
  const p = platform
  if (!p.backupExportStart || !p.backupExportChunk || !p.backupExportFinish || !p.backupExportAbort) return null
  return {
    start: (opts) => p.backupExportStart?.(opts) as ReturnType<ArchiveBridge['start']>,
    chunk: (token, text) => p.backupExportChunk?.(token, text) as Promise<void>,
    finish: (token, args) => p.backupExportFinish?.(token, args) as ReturnType<ArchiveBridge['finish']>,
    abort: (token) => p.backupExportAbort?.(token) as Promise<void>,
  }
}

/** Storage side of an import; `archivePath` is set when attachments come from a zip. */
export async function getImportDeps(archivePath: string | null): Promise<ImportDeps> {
  const meta = await getMetaStorage()
  return {
    getAllKeys: () => storage.getAllKeys(),
    getItem: (key) => storage.getItem(key, null),
    setItem: (key, value) => storage.setItemNow(key, value),
    removeItem: (key) => storage.removeItem(key),
    chatMeta: {
      getById: (id) => meta.getById(id),
      create: (record) => meta.create(record),
      delete: (id) => meta.delete(id),
    },
    importBlobs: archivePath
      ? async () => {
          const r = await platform.backupImportBlobs?.(archivePath)
          if (!r?.ok) throw new Error(r?.error || 'Attachments could not be restored')
        }
      : undefined,
    undoBlobs: async () => {
      await platform.backupUndoBlobs?.()
    },
    saveUndo: async (json) => {
      await platform.backupUndoSave?.(json)
    },
  }
}
