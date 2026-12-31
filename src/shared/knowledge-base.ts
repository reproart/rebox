export const KNOWLEDGE_BASE_MAX_FILE_SIZE = 50 * 1024 * 1024
export const KNOWLEDGE_BASE_MAX_FILE_SIZE_LABEL = '50 MB'
export const KNOWLEDGE_BASE_MAX_PARSED_CONTENT_SIZE = 20 * 1024 * 1024
export const KNOWLEDGE_BASE_MAX_PARSED_CONTENT_SIZE_LABEL = '20 MB'
export const KNOWLEDGE_BASE_PARSED_CONTENT_TOO_LARGE_ERROR = 'knowledge_base_parsed_content_too_large'

/** Files a knowledge base folder source picks up (see src/main/knowledge-base/source-sync.ts) */
export const KB_SOURCE_MAX_FILES = 5000

const KB_BASE_EXTENSIONS = ['.pdf', '.docx', '.txt', '.md', '.rtf', '.pptx', '.xlsx', '.csv', '.epub']
/** only for the remote document parsers */
const KB_EXTENDED_EXTENSIONS = ['.doc', '.ppt', '.xls']
/** only when the knowledge base has a vision model */
const KB_IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']

export function kbSupportedExtensions(opts: { extended: boolean; images: boolean }): Set<string> {
  return new Set([
    ...KB_BASE_EXTENSIONS,
    ...(opts.extended ? KB_EXTENDED_EXTENSIONS : []),
    ...(opts.images ? KB_IMAGE_EXTENSIONS : []),
  ])
}

const KB_MIME_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.rtf': 'application/rtf',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.csv': 'text/csv',
  '.epub': 'application/epub+zip',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
}

export function kbMimeType(extension: string): string {
  return KB_MIME_TYPES[extension.toLowerCase()] ?? 'text/plain'
}

/** A passage of a document with what stands around it, for a look at the source of an answer */
export interface KbPassage {
  /** the base the document is in */
  base: string
  /** the passage as it is now; '' when the document has no such piece any more */
  text: string
  before: string
  after: string
  /** the file is still where it was */
  canOpen: boolean
}

/** What one scan of a folder source did (see src/main/knowledge-base/source-sync.ts) */
export interface KbSyncSummary {
  added: number
  changed: number
  moved: number
  removed: number
  unchanged: number
  /** files that vanished but were not removed, and why */
  held: { count: number; reason: 'incomplete-scan' | 'mass-removal' | null }
  errors: string[]
  /** the folder cannot be read (disk not mounted, folder renamed): nothing was changed */
  unavailable: boolean
  truncated: boolean
  scannedAt: number
}

/** A folder connected to a knowledge base, as the settings screen shows it */
export interface KbSourceInfo {
  id: number
  path: string
  /** the folder can be read now (an unplugged drive or a renamed folder cannot) */
  available: boolean
  syncing: boolean
  lastScanAt: number | null
  lastScan: KbSyncSummary | null
  /** files of this folder by status: pending, processing, done, failed, paused */
  counts: Record<string, number>
  /** files the user removed by hand, which a scan does not bring back */
  excluded: number
  /** changes in the folder are followed: 'on'; 'failed' when the system cannot watch it; 'off' when not asked for */
  watch: 'on' | 'failed' | 'off'
}

export type KbSourcePick =
  | { cancelled: true }
  | { error: string }
  | { token: string; path: string; files: number; bytes: number; truncated: boolean }
