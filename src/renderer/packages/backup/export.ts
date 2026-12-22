import type { BackupExportResult } from '@shared/backup'
import type { ProviderInfo, Settings } from '@shared/types'
import { mapValues } from 'lodash'
import { StorageKey } from '@/storage/StoreStorage'

export enum ExportDataItem {
  Setting = 'setting',
  Key = 'key',
  Conversations = 'conversations',
  Copilot = 'copilot',
  Reading = 'reading',
}

export interface SkippedEntry {
  key: string
  reason: string
}

export interface ExportReport {
  /** chats written (one per session:* key) */
  chats: number
  settings: boolean
  copilots: boolean
  /** the user's notes are in the file */
  notes?: boolean
  tasks?: boolean
  /** highlights, bookmarks and the books that were opened */
  reading?: boolean
  /** attachments and pictures in the archive (zip exports only) */
  blobs?: number
  /** everything that was meant to be in the file but is not */
  skipped: SkippedEntry[]
}

/** What the export reads from: the key-value storage and the chat list in the database. */
export interface ExportSources {
  getAllKeys(): Promise<string[]>
  getItem(key: string): Promise<unknown | null>
  getChatList(): Promise<unknown[]>
}

/** Keys that go into the file for the chosen items; the same rules decide what a backup holds. */
export function shouldExportKey(key: string, items: ExportDataItem[]): boolean {
  if (key === StorageKey.Configs) return false // the install id stays with the install
  if (key === StorageKey.ChatSessionsList) return false // written from the database
  if (key === StorageKey.ConfigVersion) return true
  if (key === StorageKey.Settings) return items.includes(ExportDataItem.Setting)
  if (key === StorageKey.MyCopilots) return items.includes(ExportDataItem.Copilot)
  // notes are passages saved from conversations: they go with them
  if (key === StorageKey.Notes) return items.includes(ExportDataItem.Conversations)
  // scheduled tasks are set up like a copilot is: they go with the copilots
  if (key === StorageKey.Tasks) return items.includes(ExportDataItem.Copilot)
  if (key === StorageKey.BookMarks || key === StorageKey.RecentBooks) return items.includes(ExportDataItem.Reading)
  if (key.startsWith('session:')) return items.includes(ExportDataItem.Conversations)
  if (key === StorageKey.ChatSessionSettings || key === StorageKey.PictureSessionSettings) {
    return items.includes(ExportDataItem.Conversations)
  }
  return false
}

/** Settings without license details and, unless asked, without any keys. */
export function cleanSettings(settings: Settings, items: ExportDataItem[]): Settings {
  const cleaned = { ...settings }
  cleaned.licenseDetail = undefined
  cleaned.licenseInstances = undefined
  if (!items.includes(ExportDataItem.Key)) {
    delete cleaned.licenseKey
    if (cleaned.providers) {
      cleaned.providers = mapValues(cleaned.providers, (provider: ProviderInfo) => {
        const copy = { ...provider }
        delete copy.apiKey
        delete copy.accessKey
        delete copy.secretKey
        delete copy.sessionToken
        return copy
      }) as unknown as { [key: string]: ProviderInfo }
    }
  }
  return cleaned
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * The backup file as JSON chunks, plus the report that fills in as it is produced. A key that
 * cannot be read is listed in `report.skipped` and in the file's `__skipped`, never dropped
 * silently; failing to list the keys at all stops the export, as a file without them would look
 * complete and not be. The import ignores the `__` entries.
 */
export function createBackupExport(items: ExportDataItem[], sources: ExportSources, date = new Date()) {
  const report: ExportReport = { chats: 0, settings: false, copilots: false, skipped: [] }

  async function* generate(): AsyncGenerator<string, void, unknown> {
    // fail before anything is written
    const allKeys = await sources.getAllKeys()

    yield '{'
    yield `"__exported_items":${JSON.stringify(items)}`
    yield `,"__exported_at":"${date.toISOString()}"`

    for (const key of allKeys) {
      if (!shouldExportKey(key, items)) continue
      let value: unknown
      try {
        value = await sources.getItem(key)
      } catch (e) {
        report.skipped.push({ key, reason: errorText(e) })
        continue
      }
      if (value === null || value === undefined) continue
      let json: string
      try {
        json = JSON.stringify(key === StorageKey.Settings ? cleanSettings(value as Settings, items) : value)
      } catch (e) {
        report.skipped.push({ key, reason: errorText(e) })
        continue
      }
      if (key === StorageKey.Settings) report.settings = true
      else if (key === StorageKey.MyCopilots) report.copilots = true
      else if (key === StorageKey.Notes) report.notes = true
      else if (key === StorageKey.Tasks) report.tasks = true
      else if (key === StorageKey.BookMarks || key === StorageKey.RecentBooks) report.reading = true
      else if (key.startsWith('session:')) report.chats++
      yield `,${JSON.stringify(key)}:${json}`
    }

    // the chat list lives in the database, not in the key-value storage
    if (items.includes(ExportDataItem.Conversations)) {
      try {
        const list = await sources.getChatList()
        if (list.length > 0) yield `,${JSON.stringify(StorageKey.ChatSessionsList)}:${JSON.stringify(list)}`
      } catch (e) {
        report.skipped.push({ key: StorageKey.ChatSessionsList, reason: errorText(e) })
      }
    }

    yield `,"__skipped":${JSON.stringify(report.skipped)}`
    yield '}'
  }

  return { generate, report }
}

export function backupFilename(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `rebox-backup-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.json`
}

/** The main process's side of an archive export (see src/main/backup/ipc.ts). */
export interface ArchiveBridge {
  start(opts: { includeBlobs: boolean }): Promise<{ token?: string; cancelled?: true; error?: string }>
  chunk(token: string, text: string): Promise<void>
  finish(
    token: string,
    args: {
      items: string[]
      counts: { chats: number; settings: boolean; copilots: boolean }
      skipped: SkippedEntry[]
    }
  ): Promise<BackupExportResult>
  abort(token: string): Promise<void>
}

const CHUNK_CHARS = 1024 * 1024

/**
 * Exports to a zip the main process writes: the key-value data goes over in pieces of about 1 MB
 * (each waits for the disk), the attachments are added there from the blob folder.
 */
export async function exportToArchive(
  items: ExportDataItem[],
  includeBlobs: boolean,
  sources: ExportSources,
  bridge: ArchiveBridge,
  date = new Date()
): Promise<{ cancelled: true } | { report: ExportReport; result: BackupExportResult }> {
  const started = await bridge.start({ includeBlobs })
  if (started.cancelled) return { cancelled: true }
  if (!started.token) throw new Error(started.error || 'Could not start the export')
  const token = started.token
  try {
    const { generate, report } = createBackupExport(items, sources, date)
    let pending = ''
    for await (const piece of generate()) {
      pending += piece
      if (pending.length >= CHUNK_CHARS) {
        await bridge.chunk(token, pending)
        pending = ''
      }
    }
    if (pending) await bridge.chunk(token, pending)
    const result = await bridge.finish(token, {
      items,
      counts: { chats: report.chats, settings: report.settings, copilots: report.copilots },
      skipped: report.skipped,
    })
    // attachments that could not be read are listed with the other skipped items
    for (const blob of result.blobs.unreadable) report.skipped.push({ key: `blob:${blob.name}`, reason: blob.reason })
    return { report, result }
  } catch (e) {
    await bridge.abort(token).catch(() => {})
    throw e
  }
}
