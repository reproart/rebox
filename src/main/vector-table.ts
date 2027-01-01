import type { VectorDb } from './knowledge-base/vector-swap'

/**
 * The tables of vectors (knowledge bases and files attached to chats), written and searched on the libsql client of
 * @mastra/libsql's vector store, without the approximate index that the library builds over each table.
 *
 * Its own search never reads that index: it compares the query with every row. But keeping the index took nearly all
 * of the time of adding a file (6–9 ms for a passage, in the main process, so the window stood still) and 14 times the
 * room on the disk. No Electron here.
 */

const named = (table: string) => {
  if (!/^[A-Za-z_]\w*$/.test(table)) throw new Error(`Not a table name: ${table}`)
  return table
}

/** The table, of the shape the library gives it, so that it can write to it and list it */
export async function ensureVectorTable(db: VectorDb, table: string, dimension: number): Promise<void> {
  if (!Number.isInteger(dimension) || dimension <= 0) throw new Error('Dimension must be a positive integer')
  await db.execute(
    `CREATE TABLE IF NOT EXISTS ${named(table)} (
      id SERIAL PRIMARY KEY,
      vector_id TEXT UNIQUE NOT NULL,
      embedding F32_BLOB(${dimension}),
      metadata TEXT DEFAULT '{}'
    )`
  )
}

export interface VectorHit {
  id: string
  /** cosine similarity */
  score: number
  metadata?: Record<string, unknown>
}

/**
 * The rows nearest to a vector, the nearest first: the same as the library's query(), which puts the vector into the
 * SQL as text and has it parsed again for every row (70 ms instead of 3 for 2000 rows).
 */
export async function nearestVectors(
  db: VectorDb,
  table: string,
  vector: number[],
  topK: number
): Promise<VectorHit[]> {
  const { rows } = await db.execute({
    // the texts are read only for the rows that are kept
    sql: `SELECT t.vector_id AS id, near.score AS score, t.metadata AS metadata
      FROM (
        SELECT rowid AS at, 1 - vector_distance_cos(embedding, ?) AS score FROM ${named(table)}
        WHERE score > -1 ORDER BY score DESC LIMIT ?
      ) near JOIN ${named(table)} t ON t.rowid = near.at
      ORDER BY near.score DESC`,
    args: [new Uint8Array(new Float32Array(vector).buffer), topK],
  })
  return (rows as { id: unknown; score: unknown; metadata: unknown }[]).map((r) => ({
    id: String(r.id),
    score: Number(r.score),
    metadata: JSON.parse(String(r.metadata ?? '{}')),
  }))
}

/**
 * Takes the indexes of earlier versions off, once, and gives their room back to the disk. The vectors and texts are
 * not touched. To be called while nothing else uses the database. Returns how many there were.
 */
export async function dropVectorIndexes(db: VectorDb): Promise<number> {
  const { rows } = await db.execute(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND sql LIKE '%libsql_vector_idx%'"
  )
  for (const row of rows as { name: unknown }[]) await db.execute(`DROP INDEX IF EXISTS ${named(String(row.name))}`)
  if (rows.length > 0) {
    await db.execute('VACUUM')
    await db.execute('PRAGMA wal_checkpoint(TRUNCATE)')
  }
  return rows.length
}
