import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { kbSupportedExtensions, type KbSyncSummary as SyncSummary } from '../../shared/knowledge-base'
import type { DocumentParserConfig } from '../../shared/types/settings'
import { getSettings } from '../store-node'
import { getLogger } from '../util'
import { getDatabase, getVectorStore, withTransaction } from './db'
import { getEffectiveParserConfig } from './parsers'
import { runSync, scanFolder } from './source-sync'

const log = getLogger('knowledge-base:source')

/**
 * Folder sources for knowledge bases (see source-sync.ts). The folder is chosen by this process in
 * its own dialog and the page only gets a one-time token for what was chosen, so the page cannot
 * point a knowledge base at a folder the user did not pick.
 */

const PICK_TTL_MS = 10 * 60 * 1000
const picks = new Map<string, { kbId: number; path: string; expires: number }>()
const syncing = new Map<number, Promise<SyncSummary>>()

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

async function extensionsFor(kbId: number): Promise<Set<string>> {
  const rs = await getDatabase().execute({
    sql: 'SELECT document_parser, vision_model FROM knowledge_base WHERE id = ?',
    args: [kbId],
  })
  const row = rs.rows[0]
  if (!row) throw new Error(`Knowledge base ${kbId} not found`)
  let parser: DocumentParserConfig | undefined
  try {
    parser = row.document_parser ? JSON.parse(String(row.document_parser)) : undefined
  } catch {
    parser = undefined
  }
  return kbSupportedExtensions({
    extended: getEffectiveParserConfig(parser).type !== 'local',
    images: String(row.vision_model ?? '').trim() !== '',
  })
}

async function deleteVectors(kbId: number, fileId: number): Promise<void> {
  try {
    // biome-ignore lint/suspicious/noExplicitAny: the vector store keeps its client in an internal field
    await (getVectorStore() as any).turso.execute({
      sql: `DELETE FROM kb_${Number(kbId)} WHERE json_extract(metadata, '$.fileId') = ?`,
      args: [fileId],
    })
  } catch (e) {
    // the index is created with the first embedding: nothing to delete before that
    if (!message(e).includes('no such table')) throw e
  }
}

async function loadSource(sourceId: number) {
  const rs = await getDatabase().execute({
    sql: 'SELECT id, kb_id, path FROM kb_source WHERE id = ?',
    args: [sourceId],
  })
  const row = rs.rows[0]
  if (!row) throw new Error('This folder is no longer connected')
  return { id: Number(row.id), kbId: Number(row.kb_id), path: String(row.path) }
}

/** One scan of a source at a time; a second request waits for and shares the running one. */
function syncSource(sourceId: number, opts: { confirmRemovals?: boolean } = {}): Promise<SyncSummary> {
  const running = syncing.get(sourceId)
  if (running) return running
  const job = (async () => {
    const source = await loadSource(sourceId)
    return runSync({ db: getDatabase(), deleteVectors }, source, await extensionsFor(source.kbId), opts)
  })().finally(() => syncing.delete(sourceId))
  syncing.set(sourceId, job)
  return job
}

/** A folder is not scanned again at start or on opening within this time of its last scan. */
export const STALE_AFTER_MS = 10 * 60 * 1000

function autoUpdateEnabled(): boolean {
  try {
    return getSettings().extension?.knowledgeBase?.autoUpdateFolders !== false
  } catch {
    return true
  }
}

/**
 * Brings the folders of one knowledge base (or of all) up to date when their last scan is old. One
 * after the other, so embedding is not started for many folders at once. A folder that cannot be read
 * is skipped, and a mass disappearance is never confirmed here: that stays the user's call.
 */
export async function syncStaleSources(kbId?: number, now = Date.now()): Promise<number> {
  if (!autoUpdateEnabled()) return 0
  const rs = await getDatabase().execute({
    sql: `SELECT id, path, last_scan_at FROM kb_source ${kbId ? 'WHERE kb_id = ?' : ''} ORDER BY id`,
    args: kbId ? [kbId] : [],
  })
  let scanned = 0
  for (const s of rs.rows) {
    const id = Number(s.id)
    if (syncing.has(id)) continue
    if (s.last_scan_at !== null && now - Number(s.last_scan_at) < STALE_AFTER_MS) continue
    try {
      if (!(await fs.promises.stat(String(s.path))).isDirectory()) continue
    } catch {
      continue
    }
    try {
      await syncSource(id)
      scanned++
    } catch (e) {
      log.warn(`automatic update of folder ${id} failed`, e)
    }
  }
  return scanned
}

export function registerKnowledgeBaseSourceHandlers() {
  ipcMain.handle('kb:source:sync-stale', async (_event, kbId: number) => {
    try {
      return { ok: true as const, scanned: await syncStaleSources(kbId) }
    } catch (e) {
      return { ok: false as const, error: message(e) }
    }
  })

  ipcMain.handle('kb:source:list', async (_event, kbId: number) => {
    const db = getDatabase()
    const sources = await db.execute({
      sql: 'SELECT id, path, last_scan_at, last_scan_json FROM kb_source WHERE kb_id = ? ORDER BY id',
      args: [kbId],
    })
    const out = []
    for (const s of sources.rows) {
      const id = Number(s.id)
      const counts = await db.execute({
        sql: 'SELECT status, COUNT(*) AS n FROM kb_file WHERE source_id = ? GROUP BY status',
        args: [id],
      })
      const excluded = await db.execute({
        sql: 'SELECT COUNT(*) AS n FROM kb_source_exclusion WHERE source_id = ?',
        args: [id],
      })
      let available = true
      try {
        available = (await fs.promises.stat(String(s.path))).isDirectory()
      } catch {
        available = false
      }
      let lastScan: SyncSummary | null = null
      try {
        lastScan = s.last_scan_json ? (JSON.parse(String(s.last_scan_json)) as SyncSummary) : null
      } catch {
        lastScan = null
      }
      out.push({
        id,
        path: String(s.path),
        available,
        syncing: syncing.has(id),
        lastScanAt: s.last_scan_at === null ? null : Number(s.last_scan_at),
        lastScan,
        counts: Object.fromEntries(counts.rows.map((r) => [String(r.status), Number(r.n)])),
        excluded: Number(excluded.rows[0]?.n ?? 0),
      })
    }
    return out
  })

  /** Step 1: the user picks a folder; nothing is saved, the page gets what was found and a token. */
  ipcMain.handle('kb:source:pick', async (_event, kbId: number) => {
    try {
      const extensions = await extensionsFor(kbId)
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const options = { properties: ['openDirectory' as const] }
      const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
      if (picked.canceled || !picked.filePaths[0]) return { cancelled: true as const }
      const folder = path.resolve(picked.filePaths[0])
      if (folder === path.parse(folder).root || folder === os.homedir()) {
        return { error: 'Choose a folder with documents, not a whole drive or the home folder' }
      }
      const existing = await getDatabase().execute({
        sql: 'SELECT id FROM kb_source WHERE kb_id = ? AND path = ?',
        args: [kbId, folder],
      })
      if (existing.rows[0]) return { error: 'This folder is already connected to this knowledge base' }
      const scan = await scanFolder(folder, extensions)
      for (const [token, p] of picks) if (p.expires < Date.now()) picks.delete(token)
      const token = randomUUID()
      picks.set(token, { kbId, path: folder, expires: Date.now() + PICK_TTL_MS })
      return {
        token,
        path: folder,
        files: scan.files.length,
        bytes: scan.files.reduce((sum, f) => sum + f.size, 0),
        truncated: scan.truncated,
      }
    } catch (e) {
      log.error('pick failed', e)
      return { error: message(e) }
    }
  })

  /** Step 2: the user confirmed what step 1 found. */
  ipcMain.handle('kb:source:add', async (_event, kbId: number, token: string) => {
    const pick = picks.get(token)
    picks.delete(token)
    if (!pick || pick.kbId !== kbId || pick.expires < Date.now()) {
      return { ok: false as const, error: 'The folder choice has expired; choose the folder again' }
    }
    try {
      const rs = await getDatabase().execute({
        sql: 'INSERT INTO kb_source (kb_id, path) VALUES (?, ?)',
        args: [kbId, pick.path],
      })
      const sourceId = Number(rs.lastInsertRowid)
      return { ok: true as const, sourceId, summary: await syncSource(sourceId) }
    } catch (e) {
      log.error('add failed', e)
      return { ok: false as const, error: message(e) }
    }
  })

  ipcMain.handle('kb:source:sync', async (_event, sourceId: number, opts?: { confirmRemovals?: boolean }) => {
    try {
      return {
        ok: true as const,
        summary: await syncSource(sourceId, { confirmRemovals: opts?.confirmRemovals === true }),
      }
    } catch (e) {
      log.error('sync failed', e)
      return { ok: false as const, error: message(e) }
    }
  })

  ipcMain.handle('kb:source:remove', async (_event, sourceId: number, deleteFiles: boolean) => {
    try {
      await withTransaction(async () => {
        const db = getDatabase()
        const source = await loadSource(sourceId)
        if (deleteFiles) {
          const files = await db.execute({ sql: 'SELECT id FROM kb_file WHERE source_id = ?', args: [sourceId] })
          for (const f of files.rows) await deleteVectors(source.kbId, Number(f.id))
          await db.execute({ sql: 'DELETE FROM kb_file WHERE source_id = ?', args: [sourceId] })
        } else {
          // the files stay in the knowledge base as if they had been added by hand
          await db.execute({
            sql: 'UPDATE kb_file SET source_id = NULL, rel_path = NULL, mtime_ms = NULL, content_hash = NULL WHERE source_id = ?',
            args: [sourceId],
          })
        }
        await db.execute({ sql: 'DELETE FROM kb_source_exclusion WHERE source_id = ?', args: [sourceId] })
        await db.execute({ sql: 'DELETE FROM kb_source WHERE id = ?', args: [sourceId] })
      })
      return { ok: true as const }
    } catch (e) {
      log.error('remove failed', e)
      return { ok: false as const, error: message(e) }
    }
  })

  /** Files the user removed by hand come back at the next scan. */
  ipcMain.handle('kb:source:restore-excluded', async (_event, sourceId: number) => {
    try {
      await getDatabase().execute({ sql: 'DELETE FROM kb_source_exclusion WHERE source_id = ?', args: [sourceId] })
      return { ok: true as const, summary: await syncSource(sourceId) }
    } catch (e) {
      return { ok: false as const, error: message(e) }
    }
  })
}
