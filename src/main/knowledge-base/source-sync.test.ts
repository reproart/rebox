// @vitest-environment node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { type Client, createClient } from '@libsql/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { kbSupportedExtensions } from '../../shared/knowledge-base'
import { initSourceSchema } from './source-schema'
import { planSync, runSync, scanFolder } from './source-sync'

const EXT = kbSupportedExtensions({ extended: false, images: false })
let dir: string
let db: Client
let deleted: [number, number][]
let staged: [number, number][]
let sourceId: number

async function setup() {
  db = createClient({ url: ':memory:' })
  await db.batch([
    `CREATE TABLE knowledge_base (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)`,
    `CREATE TABLE kb_file (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kb_id INTEGER NOT NULL, filename TEXT NOT NULL, filepath TEXT NOT NULL,
      mime_type TEXT NOT NULL, file_size INTEGER DEFAULT 0, chunk_count INTEGER DEFAULT 0, total_chunks INTEGER DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending', error TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, processing_started_at DATETIME)`,
  ])
  await initSourceSchema(db)
  await db.execute("INSERT INTO knowledge_base (name) VALUES ('kb')")
  const rs = await db.execute({ sql: 'INSERT INTO kb_source (kb_id, path) VALUES (1, ?)', args: [dir] })
  sourceId = Number(rs.lastInsertRowid)
}

const sync = (opts: { confirmRemovals?: boolean; maxFiles?: number } = {}) =>
  runSync(
    {
      db,
      deleteVectors: async (kb, file) => void deleted.push([kb, file]),
      deleteStaged: async (kb, file) => void staged.push([kb, file]),
    },
    { id: sourceId, kbId: 1, path: dir },
    EXT,
    opts
  )

const write = (rel: string, text: string, mtimeSec?: number) => {
  const file = path.join(dir, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
  if (mtimeSec) fs.utimesSync(file, mtimeSec, mtimeSec)
  return file
}
const rows = async () =>
  (await db.execute('SELECT id, filename, rel_path, status, chunk_count FROM kb_file ORDER BY rel_path')).rows.map(
    (r) => ({
      ...r,
    })
  )

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kbsrc-'))
  deleted = []
  staged = []
  await setup()
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('scanFolder', () => {
  it('takes supported files and skips hidden folders, node_modules, links and other types', async () => {
    write('a.md', 'a')
    write('sub/b.pdf', 'b')
    write('.obsidian/c.md', 'c')
    write('node_modules/d.md', 'd')
    write('.hidden.md', 'e')
    write('notes.exe', 'f')
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'kbout-'))
    fs.writeFileSync(path.join(outside, 'secret.md'), 'secret')
    fs.symlinkSync(path.join(outside, 'secret.md'), path.join(dir, 'link.md'))
    fs.symlinkSync(outside, path.join(dir, 'linkdir'))
    const r = await scanFolder(dir, EXT)
    expect(r.files.map((f) => f.rel)).toEqual(['a.md', 'sub/b.pdf'])
    expect(r.complete).toBe(true)
    fs.rmSync(outside, { recursive: true })
  })

  it('stops at the limit and says the scan is not complete', async () => {
    for (let i = 0; i < 5; i++) write(`f${i}.md`, 'x')
    const r = await scanFolder(dir, EXT, 3)
    expect(r.files).toHaveLength(3)
    expect(r.truncated).toBe(true)
    expect(r.complete).toBe(false)
  })

  it('is incomplete when a folder cannot be read', async () => {
    write('ok.md', 'x')
    write('locked/y.md', 'y')
    fs.chmodSync(path.join(dir, 'locked'), 0)
    const r = await scanFolder(dir, EXT)
    fs.chmodSync(path.join(dir, 'locked'), 0o755)
    if (process.getuid?.() === 0) return // root reads it anyway
    expect(r.complete).toBe(false)
    expect(r.errors[0]).toContain('locked')
  })
})

describe('planSync', () => {
  const file = (rel: string, size = 1, mtimeMs = 1) => ({ rel, abs: `/x/${rel}`, size, mtimeMs })
  const row = (id: number, rel: string, hash: string, over = {}) => ({
    id,
    filepath: `/x/${rel}`,
    rel_path: rel,
    mtime_ms: 1,
    file_size: 1,
    content_hash: hash,
    status: 'done',
    ...over,
  })
  const hashes: Record<string, string> = {}
  const hash = async (f: string) => hashes[f] ?? `h:${f}`

  it('does not read a file whose time and size are the same', async () => {
    let reads = 0
    const plan = await planSync({
      disk: [file('a.md')],
      rows: [row(1, 'a.md', 'x')],
      excluded: new Set(),
      hash: async () => (reads++, 'x'),
    })
    expect(reads).toBe(0)
    expect(plan).toEqual({ actions: [], unchanged: 1 })
  })

  it('tells a moved file from a new one and a removed one by content', async () => {
    hashes['/x/new/name.md'] = 'same'
    const plan = await planSync({
      disk: [file('new/name.md'), file('fresh.md')],
      rows: [row(1, 'old.md', 'same'), row(2, 'gone.md', 'other')],
      excluded: new Set(),
      hash,
    })
    expect(plan.actions.map((a) => a.type).sort()).toEqual(['add', 'move', 'remove'])
  })

  it('leaves out files the user excluded', async () => {
    const plan = await planSync({ disk: [file('skip.md')], rows: [], excluded: new Set(['skip.md']), hash })
    expect(plan.actions).toEqual([])
  })

  it('does not re-index a file that is being embedded right now', async () => {
    const plan = await planSync({
      disk: [file('a.md', 2, 9)],
      rows: [row(1, 'a.md', 'x', { status: 'processing' })],
      excluded: new Set(),
      hash,
    })
    expect(plan.actions.map((a) => a.type)).toEqual(['busy'])
  })
})

describe('runSync', () => {
  it('adds a folder, then does nothing when nothing changed', async () => {
    write('a.md', 'alpha')
    write('sub/b.txt', 'beta')
    const first = await sync()
    expect(first).toMatchObject({ added: 2, changed: 0, removed: 0, unavailable: false })
    expect((await rows()).map((r) => [r.rel_path, r.status])).toEqual([
      ['a.md', 'pending'],
      ['sub/b.txt', 'pending'],
    ])
    const second = await sync()
    expect(second).toMatchObject({ added: 0, changed: 0, removed: 0, unchanged: 2 })
    expect(deleted).toEqual([])
  })

  it('re-indexes a changed file that is searchable: its vectors stay until the new ones are ready', async () => {
    write('a.md', 'alpha', 1000)
    await sync()
    await db.execute("UPDATE kb_file SET status = 'done', chunk_count = 7")
    const id = (await rows())[0].id
    write('a.md', 'alpha changed', 2000)
    const r = await sync()
    expect(r.changed).toBe(1)
    expect(deleted).toEqual([]) // the live vectors are not touched
    expect(staged).toEqual([[1, Number(id)]]) // only an earlier attempt's staging is cleared
    expect((await rows())[0]).toMatchObject({ id, status: 'pending', chunk_count: 0 })
    const flag = await db.execute('SELECT reindexing FROM kb_file')
    expect(Number(flag.rows[0].reindexing)).toBe(1)
  })

  it('drops the vectors of a changed file that never finished indexing (there is nothing to keep)', async () => {
    write('a.md', 'alpha', 1000)
    await sync()
    await db.execute("UPDATE kb_file SET status = 'failed', chunk_count = 3")
    const id = (await rows())[0].id
    write('a.md', 'alpha changed', 2000)
    await sync()
    expect(deleted).toEqual([[1, Number(id)]])
    expect(Number((await db.execute('SELECT reindexing FROM kb_file')).rows[0].reindexing)).toBe(0)
  })

  it('keeps a paused file paused when it changes', async () => {
    write('a.md', 'alpha', 1000)
    await sync()
    await db.execute("UPDATE kb_file SET status = 'paused', chunk_count = 2")
    write('a.md', 'alpha changed', 2000)
    await sync()
    expect((await rows())[0].status).toBe('paused')
  })

  it('only refreshes the time when a file was touched but not changed', async () => {
    write('a.md', 'alpha', 1000)
    await sync()
    await db.execute("UPDATE kb_file SET status = 'done', chunk_count = 7")
    fs.utimesSync(path.join(dir, 'a.md'), 3000, 3000)
    const r = await sync()
    expect(r).toMatchObject({ changed: 0, unchanged: 0 })
    expect((await rows())[0]).toMatchObject({ status: 'done', chunk_count: 7 })
    expect((await sync()).unchanged).toBe(1)
  })

  it('treats a rename as a move: same row, no new embeddings', async () => {
    write('old.md', 'content that stays')
    await sync()
    await db.execute("UPDATE kb_file SET status = 'done', chunk_count = 3")
    fs.mkdirSync(path.join(dir, 'moved'))
    fs.renameSync(path.join(dir, 'old.md'), path.join(dir, 'moved', 'new.md'))
    const r = await sync()
    expect(r).toMatchObject({ moved: 1, added: 0, removed: 0 })
    expect(deleted).toEqual([])
    expect((await rows())[0]).toMatchObject({
      rel_path: 'moved/new.md',
      filename: 'new.md',
      status: 'done',
      chunk_count: 3,
    })
  })

  it('removes a file that is gone, with its vectors', async () => {
    write('a.md', 'a')
    write('b.md', 'b')
    await sync()
    fs.rmSync(path.join(dir, 'b.md'))
    const r = await sync()
    expect(r.removed).toBe(1)
    expect((await rows()).map((x) => x.rel_path)).toEqual(['a.md'])
    expect(deleted).toHaveLength(1)
  })

  it('changes nothing when the folder is not there (a disk that is not mounted)', async () => {
    write('a.md', 'a')
    await sync()
    fs.rmSync(dir, { recursive: true })
    const r = await sync()
    expect(r.unavailable).toBe(true)
    expect(await rows()).toHaveLength(1)
    expect(deleted).toEqual([])
    fs.mkdirSync(dir)
  })

  it('removes nothing from a scan that stopped at the file limit', async () => {
    for (let i = 0; i < 4; i++) write(`f${i}.md`, `x${i}`)
    await sync()
    const r = await sync({ maxFiles: 2 })
    expect(r.truncated).toBe(true)
    expect(r.removed).toBe(0)
    expect(r.held).toEqual({ count: 2, reason: 'incomplete-scan' })
    expect(await rows()).toHaveLength(4)
  })

  it('holds a mass disappearance until the user confirms it', async () => {
    for (let i = 0; i < 30; i++) write(`f${String(i).padStart(2, '0')}.md`, `x${i}`)
    write('keep.md', 'keep')
    await sync()
    for (let i = 0; i < 30; i++) fs.rmSync(path.join(dir, `f${String(i).padStart(2, '0')}.md`))
    const held = await sync()
    expect(held.removed).toBe(0)
    expect(held.held).toEqual({ count: 30, reason: 'mass-removal' })
    expect(await rows()).toHaveLength(31)
    const done = await sync({ confirmRemovals: true })
    expect(done.removed).toBe(30)
    expect((await rows()).map((r) => r.rel_path)).toEqual(['keep.md'])
  })

  it('does not bring back a file the user excluded', async () => {
    write('a.md', 'a')
    write('b.md', 'b')
    await db.execute({
      sql: 'INSERT INTO kb_source_exclusion (source_id, rel_path) VALUES (?, ?)',
      args: [sourceId, 'b.md'],
    })
    await sync()
    expect((await rows()).map((r) => r.rel_path)).toEqual(['a.md'])
  })

  it('marks a file over the size limit as failed instead of embedding it', async () => {
    const huge = write('huge.md', 'x')
    fs.truncateSync(huge, 51 * 1024 * 1024) // a sparse file: no real disk used
    write('small.md', 'small')
    await sync()
    const rs = await db.execute('SELECT rel_path, status, error FROM kb_file ORDER BY rel_path')
    expect(rs.rows.map((r) => [r.rel_path, r.status])).toEqual([
      ['huge.md', 'failed'],
      ['small.md', 'pending'],
    ])
    expect(String(rs.rows[0].error)).toMatch(/50 MB/)
  })

  it('records the result of the scan on the source', async () => {
    write('a.md', 'a')
    await sync()
    const rs = await db.execute({
      sql: 'SELECT last_scan_at, last_scan_json FROM kb_source WHERE id = ?',
      args: [sourceId],
    })
    expect(Number(rs.rows[0].last_scan_at)).toBeGreaterThan(0)
    expect(JSON.parse(String(rs.rows[0].last_scan_json))).toMatchObject({ added: 1 })
  })
})
