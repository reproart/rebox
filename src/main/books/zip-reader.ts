import yauzl from 'yauzl'

/** The most a book may hold once unpacked: a zip that claims more is refused (a "zip bomb") */
export const MAX_UNPACKED_BYTES = 400 * 1024 * 1024
const MAX_ENTRY_BYTES = 60 * 1024 * 1024

export interface ZipFiles {
  names: string[]
  has(name: string): boolean
  read(name: string): Promise<Buffer | null>
}

/** A zip held in memory whose files are unpacked when asked for (the names are the paths inside it) */
export async function openZipBuffer(buffer: Buffer): Promise<ZipFiles> {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, validateEntrySizes: true }, (err, z) =>
      err || !z ? reject(err ?? new Error('Not a zip file')) : resolve(z)
    )
  })
  return filesOf(zip)
}

/**
 * A zip on the disk, read where it is: only the list of files is read at once, and a file when it is asked for. Used when
 * a few details of many books are wanted (the list of a folder): the whole book is not read. Close it when done.
 */
export async function openZipPath(file: string): Promise<ZipFiles & { close(): void }> {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, validateEntrySizes: true, autoClose: false }, (err, z) =>
      err || !z ? reject(err ?? new Error('Not a zip file')) : resolve(z)
    )
  })
  const files = await filesOf(zip)
  return { ...files, close: () => zip.close() }
}

async function filesOf(zip: yauzl.ZipFile): Promise<ZipFiles> {
  const entries = new Map<string, yauzl.Entry>()
  let total = 0
  await new Promise<void>((resolve, reject) => {
    zip.on('entry', (entry: yauzl.Entry) => {
      total += entry.uncompressedSize
      if (total > MAX_UNPACKED_BYTES) {
        zip.close()
        reject(new Error('The book is too large once unpacked'))
        return
      }
      if (!entry.fileName.endsWith('/')) entries.set(entry.fileName, entry)
      zip.readEntry()
    })
    zip.on('end', resolve)
    zip.on('error', reject)
    zip.readEntry()
  })
  return {
    names: [...entries.keys()],
    has: (name) => entries.has(name),
    read: (name) =>
      new Promise<Buffer | null>((resolve, reject) => {
        const entry = entries.get(name)
        if (!entry || entry.uncompressedSize > MAX_ENTRY_BYTES) return resolve(null)
        zip.openReadStream(entry, (err, stream) => {
          if (err || !stream) return reject(err ?? new Error('Cannot read the file'))
          const chunks: Buffer[] = []
          stream.on('data', (c: Buffer) => chunks.push(c))
          stream.on('end', () => resolve(Buffer.concat(chunks as unknown as Uint8Array[])))
          stream.on('error', reject)
        })
      }),
  }
}
