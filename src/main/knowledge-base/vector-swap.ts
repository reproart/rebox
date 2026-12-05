/**
 * Re-indexing a changed file without the file vanishing from search meanwhile.
 *
 * The old vectors of the file stay in the knowledge base's index (`kb_<id>`) and keep answering. The
 * new ones are written to a staging index of the same shape (`kb_<id>_stage`) as the worker embeds
 * the file, and only when all chunks are there does `swapStaged` replace the old vectors by the new
 * ones in one transaction: a search sees the file entirely old or entirely new, never a mix and
 * never nothing. A file that has no vectors yet (first indexing) is written straight to the index.
 * No Electron here: it works on the libsql client of the vector store.
 */

export interface VectorDb {
  execute(stmt: string | { sql: string; args?: unknown[] }): Promise<{ rows: unknown[] }>
  batch(stmts: (string | { sql: string; args?: unknown[] })[], mode?: 'write' | 'read' | 'deferred'): Promise<unknown>
}

export const indexName = (kbId: number) => `kb_${Number(kbId)}`
export const stageName = (kbId: number) => `kb_${Number(kbId)}_stage`

const byFile = "json_extract(metadata, '$.fileId') = ?"

const missingTable = (e: unknown) => e instanceof Error && e.message.includes('no such table')

async function deleteFrom(db: VectorDb, table: string, fileId: number): Promise<void> {
  try {
    await db.execute({ sql: `DELETE FROM ${table} WHERE ${byFile}`, args: [fileId] })
  } catch (e) {
    // an index is created with the first embedding: there is nothing to delete before that
    if (!missingTable(e)) throw e
  }
}

/** The file's vectors in the live index and in the staging index. */
export async function deleteFileVectors(db: VectorDb, kbId: number, fileId: number): Promise<void> {
  await deleteFrom(db, indexName(kbId), fileId)
  await deleteFrom(db, stageName(kbId), fileId)
}

/** Only what was staged for the file (a re-index starts from nothing). */
export async function deleteStaged(db: VectorDb, kbId: number, fileId: number): Promise<void> {
  await deleteFrom(db, stageName(kbId), fileId)
}

/** Replaces the file's live vectors by its staged ones, atomically. Returns how many vectors the file has live now, or -1 when nothing was staged and nothing was changed. */
export async function swapStaged(db: VectorDb, kbId: number, fileId: number): Promise<number> {
  const live = indexName(kbId)
  const stage = stageName(kbId)
  // Nothing staged (a swap that already happened, then a restart): the live vectors must stay as they are.
  try {
    const staged = await db.execute({ sql: `SELECT count(*) AS n FROM ${stage} WHERE ${byFile}`, args: [fileId] })
    if (Number((staged.rows[0] as { n?: unknown } | undefined)?.n ?? 0) === 0) return -1
  } catch (e) {
    if (missingTable(e)) return -1
    throw e
  }
  await db.batch(
    [
      { sql: `DELETE FROM ${live} WHERE ${byFile}`, args: [fileId] },
      {
        sql: `INSERT INTO ${live} (vector_id, embedding, metadata) SELECT vector_id, embedding, metadata FROM ${stage} WHERE ${byFile}`,
        args: [fileId],
      },
      { sql: `DELETE FROM ${stage} WHERE ${byFile}`, args: [fileId] },
    ],
    'write'
  )
  const rs = await db.execute({ sql: `SELECT count(*) AS n FROM ${live} WHERE ${byFile}`, args: [fileId] })
  return Number((rs.rows[0] as { n?: unknown } | undefined)?.n ?? 0)
}
