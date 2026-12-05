// @vitest-environment node
import { type Client, createClient } from '@libsql/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let db: Client
let embedCalls = 0
let failOnCall = 0
let onEmbed: (() => Promise<void>) | null = null

const fakeStore = () => ({
  get turso() {
    return db
  },
  async createIndex({ indexName }: { indexName: string; dimension: number }) {
    await db.execute(
      `CREATE TABLE IF NOT EXISTS ${indexName} (id INTEGER PRIMARY KEY, vector_id TEXT UNIQUE NOT NULL, embedding BLOB, metadata TEXT DEFAULT '{}')`
    )
  },
  async upsert({
    indexName,
    vectors,
    metadata,
  }: {
    indexName: string
    vectors: number[][]
    metadata: Record<string, unknown>[]
  }) {
    for (let i = 0; i < vectors.length; i++) {
      await db.execute({
        sql: `INSERT INTO ${indexName} (vector_id, embedding, metadata) VALUES (?, x'00', ?)`,
        args: [`${indexName}-${Math.random()}`, JSON.stringify(metadata[i])],
      })
    }
  },
})

vi.mock('../adapters/sentry', () => ({ sentry: { withScope: vi.fn(), captureException: vi.fn() } }))
vi.mock('../util', () => ({ getLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))
vi.mock('./db', () => ({
  getDatabase: () => db,
  getVectorStore: () => fakeStore(),
  checkProcessingTimeouts: vi.fn(),
}))
vi.mock('./model-providers', () => ({
  getEmbeddingProvider: async () => ({
    specificationVersion: 'v2',
    provider: 'fake',
    modelId: 'fake',
    maxEmbeddingsPerCall: 1000,
    supportsParallelCalls: false,
    doEmbed: async ({ values }: { values: string[] }) => {
      embedCalls++
      if (failOnCall && embedCalls === failOnCall) throw new Error('embedding service down')
      await onEmbed?.()
      return { embeddings: values.map(() => [1, 0, 0]), usage: { tokens: values.length }, warnings: [] }
    },
  }),
  getRerankProvider: async () => null,
}))
let content = ''
vi.mock('./parsers', () => ({
  getEffectiveParserConfig: () => ({ type: 'local' }),
  parseFileWithRouter: async () => ({ content, parserUsed: 'local' }),
}))

import { processFileWithMastra } from './file-loaders'
import { initSourceSchema } from './source-schema'

const paragraphs = (tag: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${tag} paragraph ${i} ${'x'.repeat(700)}`).join('\n\n')
const live = async () =>
  (await db.execute('SELECT metadata FROM kb_1')).rows.map(
    (r) => JSON.parse(String(r.metadata)) as { text: string; fileId: number }
  )
const staged = async () => {
  try {
    return (await db.execute('SELECT count(*) AS n FROM kb_1_stage')).rows[0].n as number
  } catch {
    return 0
  }
}
const row = async () => (await db.execute('SELECT status, chunk_count, reindexing FROM kb_file WHERE id = 1')).rows[0]
const run = () =>
  processFileWithMastra('/x/a.md', { fileId: 1, filename: 'a.md', mimeType: 'text/markdown' }, 1, {
    type: 'local',
  } as never)

beforeEach(async () => {
  db = createClient({ url: ':memory:' })
  await db.batch([
    'CREATE TABLE knowledge_base (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)',
    `CREATE TABLE kb_file (id INTEGER PRIMARY KEY AUTOINCREMENT, kb_id INTEGER, filename TEXT, filepath TEXT, mime_type TEXT, file_size INTEGER DEFAULT 0,
      chunk_count INTEGER DEFAULT 0, total_chunks INTEGER DEFAULT 0, status TEXT DEFAULT 'pending', error TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      processing_started_at DATETIME, parser_type TEXT)`,
  ])
  await initSourceSchema(db)
  await db.execute(
    "INSERT INTO kb_file (kb_id, filename, filepath, mime_type, status) VALUES (1, 'a.md', '/x/a.md', 'text/markdown', 'processing')"
  )
  embedCalls = 0
  failOnCall = 0
  onEmbed = null
})

describe('re-indexing a changed file', () => {
  it('first indexing writes straight to the index', async () => {
    content = paragraphs('old', 8)
    await run()
    expect((await live()).length).toBeGreaterThan(0)
    expect(await staged()).toBe(0)
    expect(await row()).toMatchObject({ status: 'done', reindexing: 0 })
  })

  it('keeps answering with the old content during the work, then switches in one step', async () => {
    content = paragraphs('old', 120)
    await run()
    const oldCount = (await live()).length
    expect(oldCount).toBeGreaterThan(100)

    // the file changed: what source-sync does for a searchable file
    await db.execute("UPDATE kb_file SET status = 'processing', chunk_count = 0, total_chunks = 0, reindexing = 1")
    content = paragraphs('new', 130)
    const seen: { texts: Set<string>; count: number }[] = []
    onEmbed = async () => {
      const rows = await live()
      seen.push({ texts: new Set(rows.map((r) => r.text.split(' ')[0])), count: rows.length })
    }
    await run()

    expect(seen.length).toBeGreaterThan(1) // the work took several batches
    for (const s of seen) {
      expect([...s.texts]).toEqual(['old']) // every moment in between: only the old content, all of it
      expect(s.count).toBe(oldCount)
    }
    const after = await live()
    expect(new Set(after.map((r) => r.text.split(' ')[0]))).toEqual(new Set(['new']))
    expect(after.every((r) => r.fileId === 1)).toBe(true)
    expect(await staged()).toBe(0)
    expect(await row()).toMatchObject({ status: 'done', reindexing: 0 })
  })

  it('a failure half-way leaves the old content live, and the retry carries on from the staged part', async () => {
    content = paragraphs('old', 60)
    await run()
    const oldCount = (await live()).length

    await db.execute("UPDATE kb_file SET status = 'processing', chunk_count = 0, total_chunks = 0, reindexing = 1")
    content = paragraphs('new', 160)
    embedCalls = 0
    failOnCall = 5 // 1 for the dimension probe, then batches 1-3 succeed, batch 4 fails
    await expect(run()).rejects.toThrow('embedding service down')
    expect((await live()).length).toBe(oldCount)
    expect(new Set((await live()).map((r) => r.text.split(' ')[0]))).toEqual(new Set(['old']))
    const done = Number((await row()).chunk_count)
    expect(done).toBeGreaterThan(0)
    expect(await staged()).toBe(done)

    failOnCall = 0
    await run() // the worker picks the file up again: chunk_count says where to continue
    const after = await live()
    expect(new Set(after.map((r) => r.text.split(' ')[0]))).toEqual(new Set(['new']))
    expect(after.length).toBe(Number((await row()).chunk_count))
    expect(await staged()).toBe(0)
  })

  it('a restart after the swap but before the flag was cleared does not wipe the live vectors', async () => {
    content = paragraphs('old', 10)
    await run()
    const before = await live()
    // state after a crash: all chunks counted, nothing staged any more, the flag still set
    await db.execute("UPDATE kb_file SET status = 'paused', reindexing = 1")
    await run()
    expect((await live()).length).toBe(before.length)
    expect(await row()).toMatchObject({ status: 'done', reindexing: 0 })
  })
})
