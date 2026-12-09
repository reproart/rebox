import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { FilesUndoStatus } from '../../shared/mcp-files'

/**
 * Undo for the Files server's changes. Before write_file or edit_file changes a file, its previous
 * content (or the fact that it did not exist) is saved here; move_file records where the file came
 * from, and delete_file keeps the whole file. "Revert" on the tool card puts things back, but only while the file is still exactly what
 * the tool left: a later change by the user or the model is never overwritten.
 *
 * Layout: <dir>/<id>.json (the record) and <id>.bin (the previous content). Records older than
 * MAX_AGE_MS are dropped, and the oldest ones go when all of them take more than MAX_TOTAL_BYTES.
 */

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
const MAX_TOTAL_BYTES = 500 * 1024 * 1024
/** a file bigger than this is not deleted by delete_file: its copy would not fit the undo store */
const MAX_DELETE_BYTES = 100 * 1024 * 1024

type UndoRecord =
  | {
      kind: 'write'
      file: string
      /** false: the tool created the file, so reverting removes it */
      existed: boolean
      /** sha256 of what the tool wrote */
      afterHash: string
      createdAt: number
      reverted?: boolean
    }
  | { kind: 'move'; from: string; to: string; createdAt: number; reverted?: boolean }
  | { kind: 'delete'; file: string; mode: number; createdAt: number; reverted?: boolean }

const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')

async function readOrNull(file: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(file)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

const exists = (p: string) =>
  fs
    .access(p)
    .then(() => true)
    .catch(() => false)

export class FilesUndo {
  constructor(private readonly dir: string) {}

  private recordPath(id: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid undo id')
    return path.join(this.dir, `${id}.json`)
  }

  private async save(record: UndoRecord, before?: Buffer): Promise<string> {
    await fs.mkdir(this.dir, { recursive: true })
    const id = randomUUID()
    if (before) await fs.writeFile(path.join(this.dir, `${id}.bin`), new Uint8Array(before))
    await fs.writeFile(this.recordPath(id), JSON.stringify(record))
    void this.prune().catch(() => undefined)
    return id
  }

  private async load(id: string): Promise<UndoRecord | null> {
    try {
      return JSON.parse(await fs.readFile(this.recordPath(id), 'utf8')) as UndoRecord
    } catch {
      return null
    }
  }

  /**
   * Writes `content` to `file`, keeping what was there before. Returns the undo id (null when the
   * content did not change).
   */
  async write(file: string, content: string): Promise<string | null> {
    const before = await readOrNull(file)
    if (before && before.toString('utf8') === content) return null
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, content, 'utf8')
    return this.save(
      { kind: 'write', file, existed: before !== null, afterHash: sha256(content), createdAt: Date.now() },
      before ?? undefined
    )
  }

  /**
   * Records a write that was already made (a script wrote the file itself): `before` is what the file
   * held when the call started (null: it did not exist). Returns the undo id, null when nothing changed.
   */
  async record(file: string, before: Buffer | null): Promise<string | null> {
    const after = await readOrNull(file)
    if (!after) return null // the script removed it again: nothing to put back but nothing new either
    if (before && Buffer.compare(new Uint8Array(before), new Uint8Array(after)) === 0) return null
    return this.save(
      {
        kind: 'write',
        file,
        existed: before !== null,
        afterHash: sha256(new Uint8Array(after)),
        createdAt: Date.now(),
      },
      before ?? undefined
    )
  }

  /** Removes a file, keeping all of it so that it can be put back. Throws when it is too big to keep. */
  async remove(file: string): Promise<string> {
    const info = await fs.stat(file)
    if (info.size > MAX_DELETE_BYTES) {
      throw new Error(
        `The file is too large to delete (${Math.round(info.size / 1024 / 1024)} MB): it could not be restored.`
      )
    }
    const before = await fs.readFile(file)
    const id = await this.save({ kind: 'delete', file, mode: info.mode & 0o777, createdAt: Date.now() }, before)
    await fs.rm(file)
    return id
  }

  async move(from: string, to: string): Promise<string> {
    await fs.mkdir(path.dirname(to), { recursive: true })
    await fs.rename(from, to)
    return this.save({ kind: 'move', from, to, createdAt: Date.now() })
  }

  async status(id: string): Promise<FilesUndoStatus> {
    const record = await this.load(id)
    if (!record) return 'expired'
    if (record.reverted) return 'reverted'
    if (record.kind === 'move') {
      return (await exists(record.to)) && !(await exists(record.from)) ? 'available' : 'changed'
    }
    // a deleted file can come back while nothing has taken its place
    if (record.kind === 'delete') return (await exists(record.file)) ? 'changed' : 'available'
    const now = await readOrNull(record.file)
    return now && sha256(new Uint8Array(now)) === record.afterHash ? 'available' : 'changed'
  }

  /** Puts the file back as it was before the tool call. Throws with a readable reason when it can't. */
  async revert(id: string): Promise<void> {
    const record = await this.load(id)
    const status = await this.status(id)
    if (!record || status === 'expired') throw new Error('Nothing to revert: the saved copy is gone.')
    if (status === 'reverted') throw new Error('This change was already reverted.')
    if (status === 'changed') {
      throw new Error('The file changed after this tool call; reverting would lose those changes.')
    }
    if (record.kind === 'move') {
      await fs.rename(record.to, record.from)
    } else if (record.kind === 'delete') {
      const before = await fs.readFile(path.join(this.dir, `${id}.bin`))
      await fs.mkdir(path.dirname(record.file), { recursive: true })
      await fs.writeFile(record.file, new Uint8Array(before), { mode: record.mode })
    } else if (record.existed) {
      const before = await fs.readFile(path.join(this.dir, `${id}.bin`))
      await fs.writeFile(record.file, new Uint8Array(before))
    } else {
      await fs.rm(record.file)
    }
    await fs.writeFile(this.recordPath(id), JSON.stringify({ ...record, reverted: true }))
    await fs.rm(path.join(this.dir, `${id}.bin`), { force: true })
  }

  /** Drops expired records, then the oldest ones while the saved copies are over the size limit */
  async prune(now = Date.now()): Promise<void> {
    let names: string[]
    try {
      names = await fs.readdir(this.dir)
    } catch {
      return
    }
    const entries: { id: string; createdAt: number; bytes: number }[] = []
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const id = name.slice(0, -5)
      const record = await this.load(id)
      const bin = await fs.stat(path.join(this.dir, `${id}.bin`)).catch(() => null)
      entries.push({ id, createdAt: record?.createdAt ?? 0, bytes: bin?.size ?? 0 })
    }
    entries.sort((a, b) => a.createdAt - b.createdAt)
    let total = entries.reduce((sum, e) => sum + e.bytes, 0)
    for (const entry of entries) {
      if (now - entry.createdAt <= MAX_AGE_MS && total <= MAX_TOTAL_BYTES) break
      await fs.rm(path.join(this.dir, `${entry.id}.json`), { force: true })
      await fs.rm(path.join(this.dir, `${entry.id}.bin`), { force: true })
      total -= entry.bytes
    }
  }
}
