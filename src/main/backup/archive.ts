import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PassThrough, type Readable } from 'node:stream'
import sanitizeFilename from 'sanitize-filename'
import yauzl from 'yauzl'
import yazl from 'yazl'
import { BACKUP_FORMAT, type BackupManifest, type ManifestEntry } from '../../shared/backup'

/**
 * Rebox backup archive (format 2): a zip with
 *   manifest.json   what is inside, what could not be read, and a SHA-256 and size of every other entry
 *   data.json       the key-value storage (settings, copilots, chats, ...): one JSON object
 *   blobs/<name>    one file per attachment, picture or parsed file, named as on disk
 * Nothing here knows about Electron: folders are passed in, so it can be tested.
 */

export const DATA_ENTRY = 'data.json'
export const MANIFEST_ENTRY = 'manifest.json'
export const BLOB_PREFIX = 'blobs/'

/** What an archive may hold; a bigger one is refused rather than unpacked into memory or onto the disk. */
export const LIMITS = {
  manifestBytes: 20 * 1024 * 1024,
  dataBytes: 400 * 1024 * 1024,
  blobBytes: 1024 * 1024 * 1024,
  entries: 200_000,
}

export class BackupError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BackupError'
  }
}

/** A blob name is a file name as sanitize-filename leaves it; anything else could point outside the folder. */
export function isSafeBlobName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= 255 &&
    name !== '.' &&
    name !== '..' &&
    !name.includes('/') &&
    !name.includes('\\') &&
    !name.includes('\0') &&
    sanitizeFilename(name) === name
  )
}

function sha256File(file: string): Promise<ManifestEntry> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    let size = 0
    fs.createReadStream(file)
      .on('data', (chunk: string | Buffer) => {
        const buf = chunk as Buffer
        size += buf.length
        hash.update(buf as unknown as Uint8Array)
      })
      .on('error', reject)
      .on('end', () => resolve({ size, sha256: hash.digest('hex') }))
  })
}

export interface BlobsSummary {
  count: number
  bytes: number
  /** blob files that could not be read: they are not in the archive */
  unreadable: { name: string; reason: string }[]
}

export async function listBlobs(blobsDir: string): Promise<{ name: string; size: number }[]> {
  let names: string[]
  try {
    names = await fs.promises.readdir(blobsDir)
  } catch {
    return []
  }
  const out: { name: string; size: number }[] = []
  for (const name of names) {
    if (!isSafeBlobName(name)) continue
    try {
      const st = await fs.promises.stat(path.join(blobsDir, name))
      if (st.isFile()) out.push({ name, size: st.size })
    } catch {
      // gone since the listing
    }
  }
  return out
}

/**
 * Writes an archive. `writeData` receives the pieces of data.json as the page produces them;
 * `finish` closes data.json, adds the blobs and the manifest and moves the file into place.
 * Until then the file has a `.partial` name, so a half-written archive is never taken for a backup.
 */
export class BackupWriter {
  private readonly zip = new yazl.ZipFile()
  private readonly data = new PassThrough()
  private readonly hash = createHash('sha256')
  private dataSize = 0
  private readonly tmp: string
  private readonly done: Promise<void>
  private failed: Error | null = null

  constructor(private readonly outPath: string) {
    this.tmp = `${outPath}.partial`
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    const out = fs.createWriteStream(this.tmp, { mode: 0o600 })
    this.done = new Promise<void>((resolve, reject) => {
      out.on('close', resolve)
      out.on('error', reject)
      this.zip.outputStream.on('error', reject)
      this.zip.outputStream.pipe(out)
    })
    this.done.catch((e) => {
      this.failed = e
    })
    this.zip.addReadStream(this.data, DATA_ENTRY, { compress: true })
  }

  /** Resolves when the piece is taken, so a producer faster than the disk waits. */
  async writeData(chunk: string): Promise<void> {
    if (this.failed) throw this.failed
    const buf = Buffer.from(chunk, 'utf8')
    this.hash.update(buf as unknown as Uint8Array)
    this.dataSize += buf.length
    if (this.dataSize > LIMITS.dataBytes)
      throw new BackupError('The chats and settings are too large for one backup file')
    if (!this.data.write(buf)) await new Promise<void>((resolve) => this.data.once('drain', resolve))
  }

  async finish(args: {
    blobsDir: string | null
    appVersion: string
    items: string[]
    counts: Omit<BackupManifest['counts'], 'blobs'>
    skipped: BackupManifest['skipped']
  }): Promise<{ path: string; size: number; blobs: BlobsSummary }> {
    this.data.end()
    const blobs: Record<string, ManifestEntry> = {}
    const summary: BlobsSummary = { count: 0, bytes: 0, unreadable: [] }
    const skipped = [...args.skipped]
    if (args.blobsDir) {
      const dir = args.blobsDir
      for (const { name } of await listBlobs(dir)) {
        const file = path.join(dir, name)
        try {
          const entry = await sha256File(file)
          if (entry.size > LIMITS.blobBytes) throw new Error('larger than 1 GB')
          blobs[name] = entry
          this.zip.addReadStreamLazy(`${BLOB_PREFIX}${name}`, { compress: false }, (cb) => {
            cb(null, fs.createReadStream(file))
          })
          summary.count++
          summary.bytes += entry.size
        } catch (e) {
          const reason = e instanceof Error ? e.message : String(e)
          summary.unreadable.push({ name, reason })
          skipped.push({ key: `blob:${name}`, reason })
        }
      }
    }
    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      app: 'rebox',
      appVersion: args.appVersion,
      exportedAt: new Date().toISOString(),
      items: args.items,
      counts: { ...args.counts, blobs: summary.count },
      skipped,
      data: { size: this.dataSize, sha256: this.hash.digest('hex') },
      blobs,
    }
    this.zip.addBuffer(Buffer.from(JSON.stringify(manifest)), MANIFEST_ENTRY)
    this.zip.end()
    await this.done
    await fs.promises.rename(this.tmp, this.outPath)
    const { size } = await fs.promises.stat(this.outPath)
    return { path: this.outPath, size, blobs: summary }
  }

  async abort(): Promise<void> {
    this.data.destroy()
    ;(this.zip.outputStream as Readable).destroy()
    await fs.promises.rm(this.tmp, { force: true })
  }
}

// ---------------------------------------------------------------- reading

function openZip(file: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, autoClose: false }, (err, zip) => {
      if (err || !zip) reject(new BackupError(`This is not a readable backup archive (${err?.message ?? 'no data'})`))
      else resolve(zip)
    })
  })
}

function entriesOf(zip: yauzl.ZipFile): Promise<Map<string, yauzl.Entry>> {
  return new Promise((resolve, reject) => {
    const entries = new Map<string, yauzl.Entry>()
    zip.on('entry', (entry: yauzl.Entry) => {
      if (entries.size >= LIMITS.entries) {
        reject(new BackupError('The archive has too many files'))
        return
      }
      if (!entry.fileName.endsWith('/')) entries.set(entry.fileName, entry)
      zip.readEntry()
    })
    zip.once('end', () => resolve(entries))
    zip.once('error', reject)
    zip.readEntry()
  })
}

function openEntry(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err || !stream) reject(new BackupError(`Cannot read ${entry.fileName}: ${err?.message ?? 'no data'}`))
      else resolve(stream)
    })
  })
}

/** Reads a whole entry into memory, refusing more than `max` bytes however large the header says it is. */
async function readEntry(zip: yauzl.ZipFile, entry: yauzl.Entry, max: number): Promise<Buffer> {
  if (entry.uncompressedSize > max) throw new BackupError(`${entry.fileName} is larger than ${max} bytes`)
  const stream = await openEntry(zip, entry)
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.length
    if (size > max) {
      stream.destroy()
      throw new BackupError(`${entry.fileName} is larger than ${max} bytes`)
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks as unknown as Uint8Array[])
}

/** Streams an entry through a hash, checking size and SHA-256 against the manifest; yields the chunks. */
async function* verified(zip: yauzl.ZipFile, entry: yauzl.Entry, expected: ManifestEntry, max: number) {
  if (entry.uncompressedSize !== expected.size || expected.size > max) {
    throw new BackupError(`${entry.fileName} does not match the manifest (size)`)
  }
  const stream = await openEntry(zip, entry)
  const hash = createHash('sha256')
  let size = 0
  for await (const chunk of stream) {
    size += chunk.length
    if (size > expected.size) {
      stream.destroy()
      throw new BackupError(`${entry.fileName} does not match the manifest (size)`)
    }
    hash.update(chunk as unknown as Uint8Array)
    yield chunk as Buffer
  }
  if (size !== expected.size || hash.digest('hex') !== expected.sha256) {
    throw new BackupError(`${entry.fileName} is damaged: its checksum does not match the manifest`)
  }
}

function parseManifest(raw: Buffer): BackupManifest {
  let m: BackupManifest
  try {
    m = JSON.parse(raw.toString('utf8'))
  } catch {
    throw new BackupError('The manifest is not valid JSON')
  }
  if (!m || m.app !== 'rebox') throw new BackupError('This archive was not made by Rebox')
  if (m.format !== BACKUP_FORMAT) {
    throw new BackupError(
      `Backup format ${m.format} is not supported by this version of Rebox (it reads ${BACKUP_FORMAT})`
    )
  }
  const okEntry = (e: ManifestEntry) =>
    e && Number.isSafeInteger(e.size) && e.size >= 0 && typeof e.sha256 === 'string' && /^[0-9a-f]{64}$/.test(e.sha256)
  if (!okEntry(m.data) || !m.blobs || typeof m.blobs !== 'object') throw new BackupError('The manifest is incomplete')
  for (const [name, e] of Object.entries(m.blobs)) {
    if (!isSafeBlobName(name) || !okEntry(e))
      throw new BackupError(`The manifest lists an unsafe attachment name: ${name}`)
  }
  return m
}

/**
 * Opens an archive and checks all of it, writing nothing: the manifest, then the checksum and size
 * of data.json and of every attachment. Returns the manifest and the data text.
 */
export async function inspectArchive(file: string): Promise<{ manifest: BackupManifest; data: string }> {
  const zip = await openZip(file)
  try {
    const entries = await entriesOf(zip)
    const mEntry = entries.get(MANIFEST_ENTRY)
    const dEntry = entries.get(DATA_ENTRY)
    if (!mEntry || !dEntry) throw new BackupError('The archive has no manifest or data: it is not a Rebox backup')
    const manifest = parseManifest(await readEntry(zip, mEntry, LIMITS.manifestBytes))

    const parts: Buffer[] = []
    for await (const chunk of verified(zip, dEntry, manifest.data, LIMITS.dataBytes)) parts.push(chunk)
    const data = Buffer.concat(parts as unknown as Uint8Array[]).toString('utf8')

    for (const [name, expected] of Object.entries(manifest.blobs)) {
      const entry = entries.get(`${BLOB_PREFIX}${name}`)
      if (!entry) throw new BackupError(`The attachment ${name} is listed in the manifest but missing from the archive`)
      for await (const _ of verified(zip, entry, expected, LIMITS.blobBytes)) {
        // reading is the check
      }
    }
    return { manifest, data }
  } finally {
    zip.close()
  }
}

/**
 * Copies the attachments into `blobsDir` that are not there yet. Each is written under a temporary
 * name, checked against the manifest and moved into place, so a failure leaves no half file.
 * Returns what was created (an undo deletes exactly these) and what already existed.
 */
export async function extractBlobs(file: string, blobsDir: string): Promise<{ created: string[]; existing: string[] }> {
  const zip = await openZip(file)
  const created: string[] = []
  const existing: string[] = []
  try {
    const entries = await entriesOf(zip)
    const mEntry = entries.get(MANIFEST_ENTRY)
    if (!mEntry) throw new BackupError('The archive has no manifest')
    const manifest = parseManifest(await readEntry(zip, mEntry, LIMITS.manifestBytes))
    await fs.promises.mkdir(blobsDir, { recursive: true })
    for (const [name, expected] of Object.entries(manifest.blobs)) {
      const target = path.join(blobsDir, name)
      if (fs.existsSync(target)) {
        existing.push(name)
        continue
      }
      const entry = entries.get(`${BLOB_PREFIX}${name}`)
      if (!entry) throw new BackupError(`The attachment ${name} is missing from the archive`)
      const tmp = `${target}.${process.pid}.partial`
      try {
        const out = fs.createWriteStream(tmp)
        for await (const chunk of verified(zip, entry, expected, LIMITS.blobBytes)) {
          if (!out.write(chunk)) await new Promise<void>((resolve) => out.once('drain', resolve))
        }
        await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())))
        await fs.promises.rename(tmp, target)
        created.push(name)
      } catch (e) {
        await fs.promises.rm(tmp, { force: true })
        // undo what this call created, so a failed import leaves the folder as it was
        for (const n of created) await fs.promises.rm(path.join(blobsDir, n), { force: true })
        throw e
      }
    }
    return { created, existing }
  } finally {
    zip.close()
  }
}
