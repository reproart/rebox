import { createHash } from 'node:crypto'
import type { Dirent } from 'node:fs'
import fs from 'node:fs'
import path from 'node:path'
import type { Client } from '@libsql/client'
import {
  KB_SOURCE_MAX_FILES,
  KNOWLEDGE_BASE_MAX_FILE_SIZE,
  kbMimeType,
  type KbSyncSummary as SyncSummary,
} from '../../shared/knowledge-base'

/**
 * Keeps the files of a knowledge base folder source in step with the disk.
 *
 *   scanFolder  walks the folder: supported files only, no hidden folders, node_modules or links;
 *   planSync    compares that with the knowledge base's rows for the source and lists what to do;
 *   runSync     does it, one file at a time, and says what happened.
 *
 * A file is "unchanged" when time and size match (no read); otherwise its SHA-256 decides: the same
 * bytes only refresh the stored time, other bytes re-index the file, and a file that vanished while a
 * new one with the same bytes appeared is a move (no new embeddings). Files are never removed on
 * the strength of an incomplete scan, an unreadable folder or a sudden mass disappearance.
 * No Electron here: the database and the vector deletion are passed in.
 */

const SKIP_DIRS = new Set(['node_modules', '__pycache__', 'venv', 'dist', 'build', 'target'])
/** more than this many removals, and at least half of the files: ask first */
const MASS_REMOVAL_MIN = 20

export interface DiskFile {
  /** path inside the source folder, with / */
  rel: string
  abs: string
  size: number
  mtimeMs: number
}

export interface ScanResult {
  files: DiskFile[]
  /** every folder was read and the file limit was not hit: only then can a missing file be called gone */
  complete: boolean
  truncated: boolean
  errors: string[]
}

export async function scanFolder(
  root: string,
  extensions: Set<string>,
  maxFiles = KB_SOURCE_MAX_FILES
): Promise<ScanResult> {
  const result: ScanResult = { files: [], complete: true, truncated: false, errors: [] }
  const walk = async (dir: string): Promise<void> => {
    let entries: Dirent[]
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true })
    } catch (e) {
      result.complete = false
      result.errors.push(`${dir}: ${e instanceof Error ? e.message : String(e)}`)
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (result.truncated) return
      const abs = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !SKIP_DIRS.has(entry.name)) await walk(abs)
        continue
      }
      // a link is neither followed nor taken: it could point anywhere
      if (!entry.isFile() || entry.name.startsWith('.')) continue
      if (!extensions.has(path.extname(entry.name).toLowerCase())) continue
      if (result.files.length >= maxFiles) {
        result.truncated = true
        result.complete = false
        return
      }
      try {
        const st = await fs.promises.stat(abs)
        result.files.push({
          rel: path.relative(root, abs).split(path.sep).join('/'),
          abs,
          size: st.size,
          mtimeMs: Math.floor(st.mtimeMs),
        })
      } catch (e) {
        result.complete = false
        result.errors.push(`${abs}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  }
  await walk(root)
  return result
}

export function hashFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    fs.createReadStream(file)
      .on('data', (chunk: string | Buffer) => hash.update(chunk as unknown as Uint8Array))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')))
  })
}

export interface SourceRow {
  id: number
  filepath: string
  rel_path: string
  mtime_ms: number | null
  file_size: number
  content_hash: string | null
  status: string
}

export type SyncAction =
  | { type: 'add'; file: DiskFile; hash: string }
  | { type: 'touch'; row: SourceRow; file: DiskFile }
  | { type: 'reindex'; row: SourceRow; file: DiskFile; hash: string }
  | { type: 'move'; row: SourceRow; file: DiskFile }
  | { type: 'remove'; row: SourceRow }
  /** changed, but the worker is embedding it right now: left for the next scan */
  | { type: 'busy'; row: SourceRow }
  | { type: 'unreadable'; rel: string; reason: string }

export interface SyncPlan {
  actions: SyncAction[]
  unchanged: number
}

export async function planSync(args: {
  disk: DiskFile[]
  rows: SourceRow[]
  excluded: Set<string>
  hash?: (file: string) => Promise<string>
}): Promise<SyncPlan> {
  const hash = args.hash ?? hashFile
  const actions: SyncAction[] = []
  const diskByRel = new Map(args.disk.map((f) => [f.rel, f]))
  const rowByRel = new Map(args.rows.map((r) => [r.rel_path, r]))
  const vanished: SourceRow[] = []
  let unchanged = 0

  for (const row of args.rows) {
    const file = diskByRel.get(row.rel_path)
    if (!file) {
      vanished.push(row)
      continue
    }
    if (row.mtime_ms === file.mtimeMs && row.file_size === file.size) {
      unchanged++
      continue
    }
    let h: string
    try {
      h = await hash(file.abs)
    } catch (e) {
      actions.push({ type: 'unreadable', rel: row.rel_path, reason: e instanceof Error ? e.message : String(e) })
      continue
    }
    if (h === row.content_hash) actions.push({ type: 'touch', row, file })
    else if (row.status === 'processing') actions.push({ type: 'busy', row })
    else actions.push({ type: 'reindex', row, file, hash: h })
  }

  const moved = new Set<number>()
  for (const file of args.disk) {
    if (rowByRel.has(file.rel) || args.excluded.has(file.rel)) continue
    let h: string
    try {
      h = await hash(file.abs)
    } catch (e) {
      actions.push({ type: 'unreadable', rel: file.rel, reason: e instanceof Error ? e.message : String(e) })
      continue
    }
    const from = vanished.find((v) => v.content_hash === h && !moved.has(v.id))
    if (from) {
      moved.add(from.id)
      actions.push({ type: 'move', row: from, file })
    } else {
      actions.push({ type: 'add', file, hash: h })
    }
  }
  for (const row of vanished) if (!moved.has(row.id)) actions.push({ type: 'remove', row })
  return { actions, unchanged }
}

export interface SyncDeps {
  db: Client
  /** deletes the vectors of one file from the knowledge base's index, live and staged */
  deleteVectors(kbId: number, fileId: number): Promise<void>
  /** deletes only what was staged for the file: its live vectors keep answering until the new ones are ready */
  deleteStaged(kbId: number, fileId: number): Promise<void>
  hash?: (file: string) => Promise<string>
  now?: () => number
}

export async function runSync(
  deps: SyncDeps,
  source: { id: number; kbId: number; path: string },
  extensions: Set<string>,
  opts: { confirmRemovals?: boolean; maxFiles?: number } = {}
): Promise<SyncSummary> {
  const { db } = deps
  const summary: SyncSummary = {
    added: 0,
    changed: 0,
    moved: 0,
    removed: 0,
    unchanged: 0,
    held: { count: 0, reason: null },
    errors: [],
    unavailable: false,
    truncated: false,
    scannedAt: (deps.now ?? Date.now)(),
  }
  const save = async () => {
    await db.execute({
      sql: 'UPDATE kb_source SET last_scan_at = ?, last_scan_json = ? WHERE id = ?',
      args: [summary.scannedAt, JSON.stringify(summary), source.id],
    })
  }

  try {
    if (!(await fs.promises.stat(source.path)).isDirectory()) throw new Error('not a folder')
  } catch {
    summary.unavailable = true
    await save()
    return summary
  }

  const scan = await scanFolder(source.path, extensions, opts.maxFiles)
  summary.truncated = scan.truncated
  summary.errors.push(...scan.errors.slice(0, 20))

  const rowsRs = await db.execute({
    sql: 'SELECT id, filepath, rel_path, mtime_ms, file_size, content_hash, status FROM kb_file WHERE source_id = ? AND rel_path IS NOT NULL',
    args: [source.id],
  })
  const rows = rowsRs.rows as unknown as SourceRow[]
  const exclRs = await db.execute({
    sql: 'SELECT rel_path FROM kb_source_exclusion WHERE source_id = ?',
    args: [source.id],
  })
  const excluded = new Set(exclRs.rows.map((r) => String(r.rel_path)))

  const plan = await planSync({ disk: scan.files, rows, excluded, hash: deps.hash })
  summary.unchanged = plan.unchanged

  const removals = plan.actions.filter((a): a is Extract<SyncAction, { type: 'remove' }> => a.type === 'remove')
  let removeAllowed = true
  if (removals.length > 0) {
    if (!scan.complete) {
      removeAllowed = false
      summary.held = { count: removals.length, reason: 'incomplete-scan' }
    } else if (removals.length >= MASS_REMOVAL_MIN && removals.length >= rows.length / 2 && !opts.confirmRemovals) {
      removeAllowed = false
      summary.held = { count: removals.length, reason: 'mass-removal' }
    }
  }

  const order: Record<SyncAction['type'], number> = {
    move: 0,
    touch: 1,
    reindex: 2,
    add: 3,
    remove: 4,
    busy: 5,
    unreadable: 6,
  }
  for (const action of [...plan.actions].sort((a, b) => order[a.type] - order[b.type])) {
    try {
      switch (action.type) {
        case 'move': {
          await db.execute({
            sql: 'UPDATE kb_file SET filepath = ?, filename = ?, rel_path = ?, mtime_ms = ?, file_size = ? WHERE id = ?',
            args: [
              action.file.abs,
              path.basename(action.file.abs),
              action.file.rel,
              action.file.mtimeMs,
              action.file.size,
              action.row.id,
            ],
          })
          summary.moved++
          break
        }
        case 'touch': {
          await db.execute({
            sql: 'UPDATE kb_file SET mtime_ms = ?, file_size = ? WHERE id = ?',
            args: [action.file.mtimeMs, action.file.size, action.row.id],
          })
          break
        }
        case 'reindex': {
          // A file that is searchable now keeps its vectors while the new ones are made; the others have none to keep.
          const searchable = action.row.status === 'done' || action.row.status === 'paused'
          if (searchable) await deps.deleteStaged(source.kbId, action.row.id)
          else await deps.deleteVectors(source.kbId, action.row.id)
          // a paused file stays paused: the user stopped it on purpose
          const status = action.row.status === 'paused' ? 'paused' : 'pending'
          await db.execute({
            sql: `UPDATE kb_file SET filepath = ?, file_size = ?, mtime_ms = ?, content_hash = ?, status = ?, error = NULL,
                  chunk_count = 0, total_chunks = 0, processing_started_at = NULL, reindexing = ? WHERE id = ?`,
            args: [
              action.file.abs,
              action.file.size,
              action.file.mtimeMs,
              action.hash,
              status,
              searchable ? 1 : 0,
              action.row.id,
            ],
          })
          summary.changed++
          break
        }
        case 'add': {
          const tooBig = action.file.size > KNOWLEDGE_BASE_MAX_FILE_SIZE
          await db.execute({
            sql: `INSERT INTO kb_file (kb_id, filename, filepath, mime_type, file_size, status, error, source_id, rel_path, mtime_ms, content_hash)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [
              source.kbId,
              path.basename(action.file.abs),
              action.file.abs,
              kbMimeType(path.extname(action.file.abs)),
              action.file.size,
              tooBig ? 'failed' : 'pending',
              tooBig ? 'The file is larger than the 50 MB limit' : null,
              source.id,
              action.file.rel,
              action.file.mtimeMs,
              action.hash,
            ],
          })
          summary.added++
          break
        }
        case 'remove': {
          if (!removeAllowed) break
          await deps.deleteVectors(source.kbId, action.row.id)
          await db.execute({ sql: 'DELETE FROM kb_file WHERE id = ?', args: [action.row.id] })
          summary.removed++
          break
        }
        case 'busy':
          // left as it is: its stored time is old, so the next scan sees the change again
          break
        case 'unreadable':
          summary.errors.push(`${action.rel}: ${action.reason}`)
          break
      }
    } catch (e) {
      const rel = 'file' in action ? action.file.rel : 'row' in action ? action.row.rel_path : action.rel
      summary.errors.push(`${rel}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  summary.errors = summary.errors.slice(0, 20)
  await save()
  return summary
}
