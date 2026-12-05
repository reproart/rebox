// @vitest-environment node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { type Client, createClient } from '@libsql/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let db: Client
const settings = { extension: { knowledgeBase: {} as { autoUpdateFolders?: boolean } } }
const runSync = vi.fn()

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() }, BrowserWindow: {}, dialog: {} }))
vi.mock('../util', () => ({ getLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))
vi.mock('../store-node', () => ({ getSettings: () => settings }))
vi.mock('./parsers', () => ({ getEffectiveParserConfig: () => ({ type: 'local' }) }))
vi.mock('./db', () => ({
  getDatabase: () => db,
  getVectorStore: () => ({}),
  withTransaction: (f: () => unknown) => f(),
}))
vi.mock('./source-sync', () => ({ runSync: (...args: unknown[]) => runSync(...args), scanFolder: vi.fn() }))

import { STALE_AFTER_MS, syncStaleSources } from './source-ipc'
import { initSourceSchema } from './source-schema'

let dir: string
const NOW = 10_000_000_000

async function addSource(kbId: number, folder: string, lastScanAt: number | null) {
  const rs = await db.execute({
    sql: 'INSERT INTO kb_source (kb_id, path, last_scan_at) VALUES (?, ?, ?)',
    args: [kbId, folder, lastScanAt],
  })
  return Number(rs.lastInsertRowid)
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kbauto-'))
  db = createClient({ url: ':memory:' })
  await db.batch([
    'CREATE TABLE knowledge_base (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, document_parser TEXT, vision_model TEXT)',
    `CREATE TABLE kb_file (id INTEGER PRIMARY KEY AUTOINCREMENT, kb_id INTEGER, filename TEXT, filepath TEXT, mime_type TEXT, file_size INTEGER DEFAULT 0,
      chunk_count INTEGER DEFAULT 0, total_chunks INTEGER DEFAULT 0, status TEXT DEFAULT 'pending', error TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, processing_started_at DATETIME)`,
  ])
  await initSourceSchema(db)
  await db.execute("INSERT INTO knowledge_base (name) VALUES ('a'), ('b')")
  runSync.mockReset().mockResolvedValue({})
  settings.extension.knowledgeBase = {}
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('automatic update of folders', () => {
  it('scans folders that were never scanned or not for a while, and only those', async () => {
    fs.mkdirSync(path.join(dir, 'fresh'))
    const fresh = await addSource(1, path.join(dir, 'fresh'), NOW - 60_000)
    fs.mkdirSync(path.join(dir, 'old'))
    const old = await addSource(1, path.join(dir, 'old'), NOW - STALE_AFTER_MS - 1)
    const never = await addSource(2, dir, null)
    expect(await syncStaleSources(undefined, NOW)).toBe(2)
    const scanned = runSync.mock.calls.map((c) => c[1].id)
    expect(scanned.sort()).toEqual([old, never].sort())
    expect(scanned).not.toContain(fresh)
  })

  it('limits itself to one knowledge base when asked', async () => {
    await addSource(1, dir, null)
    const other = await addSource(2, dir, null)
    expect(await syncStaleSources(2, NOW)).toBe(1)
    expect(runSync.mock.calls[0][1].id).toBe(other)
  })

  it('does nothing when the switch is off', async () => {
    await addSource(1, dir, null)
    settings.extension.knowledgeBase = { autoUpdateFolders: false }
    expect(await syncStaleSources(undefined, NOW)).toBe(0)
    expect(runSync).not.toHaveBeenCalled()
  })

  it('skips a folder that cannot be read (a disk that is not connected)', async () => {
    await addSource(1, path.join(dir, 'gone'), null)
    expect(await syncStaleSources(undefined, NOW)).toBe(0)
    expect(runSync).not.toHaveBeenCalled()
  })

  it('never confirms the removal of many files by itself', async () => {
    await addSource(1, dir, null)
    await syncStaleSources(undefined, NOW)
    expect(runSync.mock.calls[0][3]?.confirmRemovals).not.toBe(true)
  })

  it('goes on with the next folder when one fails', async () => {
    const a = await addSource(1, dir, null)
    const b = await addSource(2, dir, null)
    runSync.mockRejectedValueOnce(new Error('boom'))
    expect(await syncStaleSources(undefined, NOW)).toBe(1)
    expect(runSync).toHaveBeenCalledTimes(2)
    expect([a, b]).toContain(runSync.mock.calls[1][1].id)
  })
})
