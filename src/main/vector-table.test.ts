// @vitest-environment node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LibSQLVector } from '@mastra/libsql'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VectorDb } from './knowledge-base/vector-swap'
import { dropVectorIndexes, ensureVectorTable, nearestVectors } from './vector-table'

let dir: string
let store: LibSQLVector
let db: VectorDb

const DIM = 32
let seed = 7
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648
  return seed / 2147483648 - 0.5
}
const vector = () => Array.from({ length: DIM }, random)
const fill = (n: number, at = 0) =>
  store.upsert({
    indexName: 'kb_1',
    vectors: Array.from({ length: n }, vector),
    ids: Array.from({ length: n }, (_, i) => `v${at + i}`),
    metadata: Array.from({ length: n }, (_, i) => ({ fileId: 1, text: `текст ${at + i}` })),
  })
const indexes = async () =>
  (await db.execute("SELECT name FROM sqlite_master WHERE sql LIKE '%libsql_vector_idx%'")).rows.length
const all = async () =>
  JSON.stringify((await db.execute('SELECT vector_id, metadata, hex(embedding) AS e FROM kb_1 ORDER BY rowid')).rows)

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectors-'))
  store = new LibSQLVector({ connectionUrl: `file:${path.join(dir, 'a.db')}` })
  db = (store as unknown as { turso: VectorDb }).turso
})
afterEach(() => {
  ;(db as unknown as { close(): void }).close()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('a table of vectors', () => {
  it('has no index, and the library writes to it, lists it and searches it', async () => {
    await ensureVectorTable(db, 'kb_1', DIM)
    await fill(20)
    await ensureVectorTable(db, 'kb_1', DIM)
    expect(await indexes()).toBe(0)
    expect(await store.listIndexes()).toEqual(['kb_1'])
    expect(await store.query({ indexName: 'kb_1', queryVector: vector(), topK: 5 })).toHaveLength(5)
  })

  it('is searched as the library does it: the same rows, scores and texts', async () => {
    await ensureVectorTable(db, 'kb_1', DIM)
    await fill(200)
    for (let i = 0; i < 5; i++) {
      const query = vector()
      const theirs = await store.query({ indexName: 'kb_1', queryVector: query, topK: 12 })
      const ours = await nearestVectors(db, 'kb_1', query, 12)
      expect(ours.map((h) => [h.id, h.metadata])).toEqual(theirs.map((h) => [h.id, h.metadata]))
      ours.forEach((h, n) => {
        expect(h.score).toBeCloseTo(theirs[n].score, 6)
      })
    }
  })

  it('says so when there is no such table, and when the vectors are of another length', async () => {
    await expect(nearestVectors(db, 'kb_2', vector(), 3)).rejects.toThrow(/no such table/)
    await ensureVectorTable(db, 'kb_1', DIM)
    await fill(1)
    await expect(nearestVectors(db, 'kb_1', [1, 2, 3], 3)).rejects.toThrow(/vector_distance/)
    await expect(nearestVectors(db, 'kb_1; DROP TABLE kb_1', vector(), 3)).rejects.toThrow(/Not a table name/)
  })
})

describe('the base of an earlier version', () => {
  it('loses its index and its weight, and nothing else', async () => {
    await store.createIndex({ indexName: 'kb_1', dimension: DIM })
    await fill(150)
    await store.deleteVector({ indexName: 'kb_1', id: 'v3' })
    await fill(10, 150)
    const before = await all()
    await db.execute('PRAGMA wal_checkpoint(TRUNCATE)')
    const size = () => fs.statSync(path.join(dir, 'a.db')).size
    const heavy = size()
    expect(await dropVectorIndexes(db)).toBe(1)
    expect(size()).toBeLessThan(heavy / 3)
    expect(await all()).toBe(before)
    expect(await dropVectorIndexes(db)).toBe(0)
    // it goes on as before
    await ensureVectorTable(db, 'kb_1', DIM)
    await fill(5, 300)
    expect(await nearestVectors(db, 'kb_1', vector(), 200)).toHaveLength(164)
  })
})
