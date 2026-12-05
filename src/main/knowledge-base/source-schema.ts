import type { Client } from '@libsql/client'

/**
 * Tables and columns for folder sources: a folder tied to a knowledge base, whose files are kept in
 * step with the disk (source-sync.ts). Separate from db.ts so tests can run it without Electron.
 */
export async function initSourceSchema(db: Client): Promise<void> {
  await db.batch([
    `CREATE TABLE IF NOT EXISTS kb_source (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kb_id INTEGER NOT NULL,
      kind TEXT NOT NULL DEFAULT 'folder',
      path TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_scan_at INTEGER,
      last_scan_json TEXT,
      UNIQUE (kb_id, path)
    )`,
    // files the user removed from a folder source by hand: a scan does not bring them back
    `CREATE TABLE IF NOT EXISTS kb_source_exclusion (
      source_id INTEGER NOT NULL,
      rel_path TEXT NOT NULL,
      PRIMARY KEY (source_id, rel_path)
    )`,
  ])
  for (const column of [
    'source_id INTEGER',
    'rel_path TEXT',
    'mtime_ms INTEGER',
    'content_hash TEXT',
    // 1: the file's content changed and its new vectors are being staged; the old ones still answer (vector-swap.ts)
    'reindexing INTEGER DEFAULT 0',
  ]) {
    await db.execute(`ALTER TABLE kb_file ADD COLUMN ${column}`).catch((error) => {
      if (!(error instanceof Error) || !error.message.includes('duplicate column name')) throw error
    })
  }
  await db.execute('CREATE INDEX IF NOT EXISTS idx_kb_file_source ON kb_file (source_id)')
}
