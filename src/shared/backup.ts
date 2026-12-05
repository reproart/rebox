/** Backup archive format 2 (see src/main/backup/archive.ts): shared by both processes. */
export const BACKUP_FORMAT = 2

export interface ManifestEntry {
  size: number
  sha256: string
}

export interface BackupManifest {
  format: number
  app: 'rebox'
  appVersion: string
  exportedAt: string
  items: string[]
  counts: { chats: number; settings: boolean; copilots: boolean; blobs: number }
  skipped: { key: string; reason: string }[]
  data: ManifestEntry
  /** by name on disk, without the blobs/ prefix */
  blobs: Record<string, ManifestEntry>
}

export interface BackupExportResult {
  path: string
  size: number
  blobs: { count: number; bytes: number; unreadable: { name: string; reason: string }[] }
}
