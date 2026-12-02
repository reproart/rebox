import { createHash } from 'node:crypto'
import { createReadStream, type Dirent } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'

/**
 * Read-only file checks for the Files server: SHA-256, the real type from the first bytes (so a
 * ".pdf" that is really an HTML page shows up), the contents of a ZIP archive, and comparing two
 * files or two folders.
 */

export async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Uint8Array)
  return hash.digest('hex')
}

async function head(file: string, bytes: number): Promise<Uint8Array> {
  const handle = await fs.open(file, 'r')
  try {
    const buf = new Uint8Array(bytes)
    const { bytesRead } = await handle.read(buf, 0, bytes, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

export type FileKind =
  | 'PDF'
  | 'PNG image'
  | 'JPEG image'
  | 'GIF image'
  | 'WebP image'
  | 'BMP image'
  | 'ZIP archive'
  | 'gzip archive'
  | 'bzip2 archive'
  | 'xz archive'
  | '7-Zip archive'
  | 'RAR archive'
  | 'tar archive'
  | 'old Microsoft Office document (doc, xls, ppt)'
  | 'SQLite database'
  | 'binary property list'
  | 'ELF executable'
  | 'Mach-O executable'
  | 'Windows executable'
  | 'MP4/MOV/HEIC media'
  | 'MP3 audio'
  | 'Ogg media'
  | 'RTF document'
  | 'HTML'
  | 'XML'
  | 'text'
  | 'empty'
  | 'binary data'

const ascii = (b: Uint8Array, at: number, s: string) =>
  b.length >= at + s.length && [...s].every((c, i) => b[at + i] === c.charCodeAt(0))
const bytesAre = (b: Uint8Array, at: number, sig: number[]) =>
  b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v)

/** What a file really is, from its first bytes */
export function detectKind(b: Uint8Array): FileKind {
  if (b.length === 0) return 'empty'
  if (ascii(b, 0, '%PDF-')) return 'PDF'
  if (bytesAre(b, 0, [0x89, 0x50, 0x4e, 0x47])) return 'PNG image'
  if (bytesAre(b, 0, [0xff, 0xd8, 0xff])) return 'JPEG image'
  if (ascii(b, 0, 'GIF8')) return 'GIF image'
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return 'WebP image'
  if (ascii(b, 0, 'BM') && b.length > 26 && b[14] >= 12 && b[15] === 0) return 'BMP image'
  if (bytesAre(b, 0, [0x50, 0x4b, 0x03, 0x04]) || bytesAre(b, 0, [0x50, 0x4b, 0x05, 0x06])) return 'ZIP archive'
  if (bytesAre(b, 0, [0x1f, 0x8b])) return 'gzip archive'
  if (ascii(b, 0, 'BZh')) return 'bzip2 archive'
  if (bytesAre(b, 0, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) return 'xz archive'
  if (bytesAre(b, 0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return '7-Zip archive'
  if (ascii(b, 0, 'Rar!')) return 'RAR archive'
  if (ascii(b, 257, 'ustar')) return 'tar archive'
  if (bytesAre(b, 0, [0xd0, 0xcf, 0x11, 0xe0])) return 'old Microsoft Office document (doc, xls, ppt)'
  if (ascii(b, 0, 'SQLite format 3\0')) return 'SQLite database'
  if (ascii(b, 0, 'bplist')) return 'binary property list'
  if (bytesAre(b, 0, [0x7f, 0x45, 0x4c, 0x46])) return 'ELF executable'
  if (
    [
      [0xfe, 0xed, 0xfa, 0xce],
      [0xfe, 0xed, 0xfa, 0xcf],
      [0xce, 0xfa, 0xed, 0xfe],
      [0xcf, 0xfa, 0xed, 0xfe],
      [0xca, 0xfe, 0xba, 0xbe],
    ].some((sig) => bytesAre(b, 0, sig))
  )
    return 'Mach-O executable'
  if (ascii(b, 0, 'MZ')) return 'Windows executable'
  if (ascii(b, 4, 'ftyp')) return 'MP4/MOV/HEIC media'
  if (ascii(b, 0, 'ID3') || bytesAre(b, 0, [0xff, 0xfb])) return 'MP3 audio'
  if (ascii(b, 0, 'OggS')) return 'Ogg media'
  if (ascii(b, 0, '{\\rtf')) return 'RTF document'
  if (b.includes(0)) return 'binary data'
  const start = new TextDecoder('utf-8', { fatal: false })
    .decode(b.subarray(0, 1024))
    .replace(/^﻿/, '')
    .trimStart()
    .toLowerCase()
  if (start.startsWith('<!doctype html') || start.startsWith('<html') || /^<head[\s>]/.test(start)) return 'HTML'
  if (start.startsWith('<?xml')) return 'XML'
  return 'text'
}

export async function detectFileKind(file: string): Promise<FileKind> {
  return detectKind(await head(file, 8192))
}

const ZIP_BASED = ['zip', 'docx', 'xlsx', 'pptx', 'epub', 'jar', 'apk', 'ipa', 'odt', 'ods', 'odp', 'whl', 'nupkg']
const EXPECTED: Record<string, FileKind[]> = {
  pdf: ['PDF'],
  png: ['PNG image'],
  jpg: ['JPEG image'],
  jpeg: ['JPEG image'],
  gif: ['GIF image'],
  webp: ['WebP image'],
  bmp: ['BMP image'],
  ...Object.fromEntries(ZIP_BASED.map((e) => [e, ['ZIP archive' as FileKind]])),
  gz: ['gzip archive'],
  tgz: ['gzip archive'],
  '7z': ['7-Zip archive'],
  rar: ['RAR archive'],
  doc: ['old Microsoft Office document (doc, xls, ppt)'],
  xls: ['old Microsoft Office document (doc, xls, ppt)'],
  ppt: ['old Microsoft Office document (doc, xls, ppt)'],
  sqlite: ['SQLite database'],
  db: ['SQLite database', 'binary data'],
  plist: ['binary property list', 'XML'],
  html: ['HTML', 'text'],
  htm: ['HTML', 'text'],
  mp4: ['MP4/MOV/HEIC media'],
  mov: ['MP4/MOV/HEIC media'],
  heic: ['MP4/MOV/HEIC media'],
  mp3: ['MP3 audio'],
}

/** A warning when the extension promises something else than the content is, or null */
export function extensionMismatch(file: string, kind: FileKind): string | null {
  const ext = path.extname(file).slice(1).toLowerCase()
  const expected = EXPECTED[ext]
  if (!expected || kind === 'empty' || expected.includes(kind)) return null
  return `the extension says .${ext}, but the content is ${kind}`
}

export const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'])
export const isImagePath = (file: string) => IMAGE_EXTENSIONS.has(path.extname(file).slice(1).toLowerCase())
export const isZipPath = (file: string) =>
  ['zip', 'jar', 'apk', 'ipa', 'whl', 'nupkg'].includes(path.extname(file).slice(1).toLowerCase())

// ---- ZIP ----

export type ZipEntry = { name: string; size: number; compressedSize: number; method: number; offset: number }

const MAX_ZIP_ENTRY_BYTES = 20 * 1024 * 1024

/** Reads `length` bytes at `position`, as a Uint8Array with a little-endian DataView over it */
async function readAt(handle: fs.FileHandle, length: number, position: number) {
  const bytes = new Uint8Array(length)
  await handle.read(bytes, 0, length, position)
  return { bytes, view: new DataView(bytes.buffer) }
}

/** The entries of a ZIP archive, from its central directory (ZIP64 archives are refused) */
export async function listZip(file: string): Promise<ZipEntry[]> {
  const handle = await fs.open(file, 'r')
  try {
    const { size } = await handle.stat()
    const tailSize = Math.min(size, 22 + 0xffff)
    const tail = (await readAt(handle, tailSize, size - tailSize)).view
    let eocd = -1
    for (let i = tailSize - 22; i >= 0; i--) {
      if (tail.getUint32(i, true) === 0x06054b50) {
        eocd = i
        break
      }
    }
    if (eocd === -1) throw new Error('not a ZIP archive (no central directory)')
    const count = tail.getUint16(eocd + 10, true)
    const cdSize = tail.getUint32(eocd + 12, true)
    const cdOffset = tail.getUint32(eocd + 16, true)
    if (count === 0xffff || cdOffset === 0xffffffff) throw new Error('ZIP64 archives are not supported')
    const { bytes, view: cd } = await readAt(handle, cdSize, cdOffset)
    const entries: ZipEntry[] = []
    let p = 0
    for (let i = 0; i < count && p + 46 <= bytes.length; i++) {
      if (cd.getUint32(p, true) !== 0x02014b50) throw new Error('damaged ZIP central directory')
      const flags = cd.getUint16(p + 8, true)
      const nameLength = cd.getUint16(p + 28, true)
      entries.push({
        name: new TextDecoder(flags & 0x800 ? 'utf-8' : 'latin1').decode(bytes.subarray(p + 46, p + 46 + nameLength)),
        method: cd.getUint16(p + 10, true),
        compressedSize: cd.getUint32(p + 20, true),
        size: cd.getUint32(p + 24, true),
        offset: cd.getUint32(p + 42, true),
      })
      p += 46 + nameLength + cd.getUint16(p + 30, true) + cd.getUint16(p + 32, true)
    }
    return entries
  } finally {
    await handle.close()
  }
}

/** The bytes of one file inside a ZIP archive (stored or deflated, up to 20 MB) */
export async function readZipEntry(file: string, entry: ZipEntry): Promise<Uint8Array> {
  if (entry.size > MAX_ZIP_ENTRY_BYTES) throw new Error(`${entry.name} is too large to read (${entry.size} bytes)`)
  if (entry.method !== 0 && entry.method !== 8) {
    throw new Error(`${entry.name} uses an unsupported compression method (${entry.method})`)
  }
  const handle = await fs.open(file, 'r')
  try {
    const local = (await readAt(handle, 30, entry.offset)).view
    if (local.getUint32(0, true) !== 0x04034b50) throw new Error('damaged ZIP entry')
    const dataStart = entry.offset + 30 + local.getUint16(26, true) + local.getUint16(28, true)
    const { bytes } = await readAt(handle, entry.compressedSize, dataStart)
    return entry.method === 0 ? bytes : new Uint8Array(inflateRawSync(bytes, { maxOutputLength: MAX_ZIP_ENTRY_BYTES }))
  } finally {
    await handle.close()
  }
}

// ---- duplicates and folder comparison ----

const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', '.cache'])
const MAX_WALK = 20_000

/** Files under a folder as relative path → size; hidden folders and node_modules are skipped */
export async function walkFiles(root: string, keep: (name: string) => boolean = () => true) {
  const files = new Map<string, number>()
  let visited = 0
  let truncated = false
  const walk = async (dir: string): Promise<void> => {
    let entries: Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const e of entries) {
      if (++visited > MAX_WALK) {
        truncated = true
        return
      }
      const full = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (!e.name.startsWith('.') && !SKIP_DIRS.has(e.name)) await walk(full)
      } else if (e.isFile() && keep(e.name)) {
        const size = await fs
          .stat(full)
          .then((s) => s.size)
          .catch(() => -1)
        if (size >= 0) files.set(path.relative(root, full), size)
      }
    }
  }
  await walk(root)
  return { files, truncated }
}

/** Groups of identical files (same size, then same SHA-256), biggest waste first; and empty files */
export async function findDuplicates(root: string, keep?: (name: string) => boolean) {
  const { files, truncated } = await walkFiles(root, keep)
  const bySize = new Map<number, string[]>()
  const empty: string[] = []
  for (const [rel, size] of files) {
    if (size === 0) empty.push(rel)
    else bySize.set(size, [...(bySize.get(size) ?? []), rel])
  }
  const groups: { size: number; sha256: string; files: string[] }[] = []
  for (const [size, rels] of bySize) {
    if (rels.length < 2) continue
    const byHash = new Map<string, string[]>()
    for (const rel of rels) {
      const h = await sha256File(path.join(root, rel)).catch(() => null)
      if (h) byHash.set(h, [...(byHash.get(h) ?? []), rel])
    }
    for (const [sha256, same] of byHash) if (same.length > 1) groups.push({ size, sha256, files: same })
  }
  groups.sort((a, b) => b.size * (b.files.length - 1) - a.size * (a.files.length - 1))
  return { groups, empty, scanned: files.size, truncated }
}

/** Two folders compared by relative path, then by size and SHA-256 */
export async function compareFolders(a: string, b: string, keep?: (name: string) => boolean) {
  const [left, right] = await Promise.all([walkFiles(a, keep), walkFiles(b, keep)])
  const onlyA = [...left.files.keys()].filter((rel) => !right.files.has(rel))
  const onlyB = [...right.files.keys()].filter((rel) => !left.files.has(rel))
  const changed: { rel: string; sizeA: number; sizeB: number }[] = []
  let same = 0
  for (const [rel, sizeA] of left.files) {
    const sizeB = right.files.get(rel)
    if (sizeB === undefined) continue
    const differs =
      sizeA !== sizeB ||
      (await sha256File(path.join(a, rel)).catch(() => 'a')) !== (await sha256File(path.join(b, rel)).catch(() => 'b'))
    if (differs) changed.push({ rel, sizeA, sizeB })
    else same++
  }
  return { onlyA, onlyB, changed, same, truncated: left.truncated || right.truncated }
}
