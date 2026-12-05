// @vitest-environment node
import { type Client, createClient } from '@libsql/client'
import { beforeEach, describe, expect, it } from 'vitest'
import { deleteFileVectors, deleteStaged, swapStaged, type VectorDb } from './vector-swap'

let db: Client
const table = (name: string) =>
  `CREATE TABLE ${name} (id INTEGER PRIMARY KEY, vector_id TEXT UNIQUE NOT NULL, embedding BLOB, metadata TEXT DEFAULT '{}')`
const put = (name: string, vectorId: string, fileId: number, text: string) =>
  db.execute({
    sql: `INSERT INTO ${name} (vector_id, embedding, metadata) VALUES (?, x'00', ?)`,
    args: [vectorId, JSON.stringify({ fileId, text })],
  })
const texts = async (name: string, fileId?: number) =>
  (await db.execute(`SELECT metadata FROM ${name} ORDER BY vector_id`)).rows
    .map((r) => JSON.parse(String(r.metadata)) as { fileId: number; text: string })
    .filter((m) => fileId === undefined || m.fileId === fileId)
    .map((m) => m.text)

beforeEach(async () => {
  db = createClient({ url: ':memory:' })
  await db.batch([table('kb_1'), table('kb_1_stage')])
  await put('kb_1', 'a1', 1, 'old a1')
  await put('kb_1', 'a2', 1, 'old a2')
  await put('kb_1', 'b1', 2, 'other file')
})

const vdb = () => db as unknown as VectorDb

describe('swapStaged', () => {
  it('replaces the live vectors of the file by the staged ones and leaves the other files alone', async () => {
    await put('kb_1_stage', 'n1', 1, 'new 1')
    await put('kb_1_stage', 'n2', 1, 'new 2')
    await put('kb_1_stage', 'n3', 1, 'new 3')
    expect(await swapStaged(vdb(), 1, 1)).toBe(3)
    expect(await texts('kb_1', 1)).toEqual(['new 1', 'new 2', 'new 3'])
    expect(await texts('kb_1', 2)).toEqual(['other file'])
    expect(await texts('kb_1_stage')).toEqual([])
  })

  it('keeps answering with the old vectors until the swap', async () => {
    await put('kb_1_stage', 'n1', 1, 'new 1')
    expect(await texts('kb_1', 1)).toEqual(['old a1', 'old a2']) // the staged ones are not in the live index
  })

  it('changes nothing when nothing was staged (a swap that already happened)', async () => {
    expect(await swapStaged(vdb(), 1, 1)).toBe(-1)
    expect(await texts('kb_1', 1)).toEqual(['old a1', 'old a2'])
  })

  it('changes nothing when there is no staging index at all', async () => {
    await db.execute('DROP TABLE kb_1_stage')
    expect(await swapStaged(vdb(), 1, 1)).toBe(-1)
    expect(await texts('kb_1', 1)).toEqual(['old a1', 'old a2'])
  })

  it('is all or nothing: a failure in the middle leaves the old vectors', async () => {
    // a staged id that clashes with a live vector of another file makes the insert fail after the delete
    await put('kb_1_stage', 'b1', 1, 'clashes')
    await expect(swapStaged(vdb(), 1, 1)).rejects.toThrow()
    expect(await texts('kb_1', 1)).toEqual(['old a1', 'old a2'])
    expect(await texts('kb_1', 2)).toEqual(['other file'])
  })
})

describe('deleting', () => {
  it('deleteFileVectors removes a file from the live and the staging index', async () => {
    await put('kb_1_stage', 'n1', 1, 'new 1')
    await deleteFileVectors(vdb(), 1, 1)
    expect(await texts('kb_1')).toEqual(['other file'])
    expect(await texts('kb_1_stage')).toEqual([])
  })

  it('deleteStaged leaves the live vectors', async () => {
    await put('kb_1_stage', 'n1', 1, 'new 1')
    await deleteStaged(vdb(), 1, 1)
    expect(await texts('kb_1', 1)).toEqual(['old a1', 'old a2'])
    expect(await texts('kb_1_stage')).toEqual([])
  })

  it('does not mind an index that does not exist yet', async () => {
    await expect(deleteFileVectors(vdb(), 99, 1)).resolves.toBeUndefined()
    await expect(deleteStaged(vdb(), 99, 1)).resolves.toBeUndefined()
  })
})
