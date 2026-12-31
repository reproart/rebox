import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  type FolderNote,
  type FolderNoteList,
  type FolderNoteWrite,
  NOTES_FOLDER_EXTENSIONS,
  NOTES_FOLDER_LIST_LIMIT,
  NOTES_FOLDER_NEW_EXTENSION,
  NOTES_FOLDER_PREVIEW_CHARS,
} from '../shared/notes-folder'
import { extractTags, normalizeTag } from '../shared/tags'

/** A library can be big (and in iCloud): how deep and how much is looked at */
export const MAX_DEPTH = 6
export const MAX_SCANNED = 4000
/** What of a file is read for the list: the preview, the search and the tags */
const READ_FOR_LIST_BYTES = 256 * 1024
/** A note larger than this is not opened (it is not a note) */
export const MAX_NOTE_BYTES = 2 * 1024 * 1024
const STAT_CONCURRENCY = 16
const SKIPPED_DIRS = new Set(['node_modules'])

const isNoteName = (name: string) =>
  !name.startsWith('.') && NOTES_FOLDER_EXTENSIONS.includes(path.extname(name).toLowerCase())

interface Entry extends FolderNote {
  /** lower case text for the search */
  lower: string
}

/**
 * The notes folder: every path the renderer names is a relative `id` that is checked here to stay inside the folder
 * (through links too) and to be a note file (an extension from the list, not hidden).
 */
export class NotesFolder {
  private readonly cache = new Map<string, { mtimeMs: number; size: number; entry: Entry }>()

  constructor(readonly root: string) {}

  private async realRoot(): Promise<string> {
    const real = await realpath(this.root)
    if (!(await stat(real)).isDirectory()) throw new Error('The notes folder is not a folder')
    return real
  }

  /** The absolute path of a note, refused when it leaves the folder or is not a note file */
  async resolve(id: unknown, mustExist = true): Promise<string> {
    if (typeof id !== 'string' || !id || id.includes('\0') || path.isAbsolute(id) || /^[a-z]:/i.test(id)) {
      throw new Error('Not a note')
    }
    const parts = id.split('/')
    if (parts.some((p) => !p || p === '.' || p === '..' || p.includes('\\'))) throw new Error('Not a note')
    if (parts.slice(0, -1).some((p) => p.startsWith('.')) || !isNoteName(parts[parts.length - 1])) {
      throw new Error('Not a note')
    }
    const root = await this.realRoot()
    const abs = path.join(root, ...parts)
    let real: string
    try {
      real = await realpath(abs)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || mustExist) throw new Error('Note not found')
      // a note that does not exist yet: its folder must exist and stay inside
      real = path.join(await realpath(path.dirname(abs)), path.basename(abs))
    }
    if (real !== root && !real.startsWith(root + path.sep)) throw new Error('Not a note')
    return real
  }

  /** The note files (path and id), within the limits of the list */
  scanFiles() {
    return this.scan()
  }

  /** The list entry of one note by its id (cached by time and size); null when it is gone */
  async entryById(id: string): Promise<FolderNote | null> {
    const abs = await this.resolve(id).catch(() => null)
    if (!abs) return null
    const entry = await this.entryOf({ abs, id })
    if (!entry) return null
    const { lower: _lower, ...note } = entry
    return note
  }

  private async scan(): Promise<{ files: { abs: string; id: string }[]; truncated: boolean }> {
    const root = await this.realRoot()
    const files: { abs: string; id: string }[] = []
    let truncated = false
    const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
      let entries: import('node:fs').Dirent[]
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        if (files.length >= MAX_SCANNED) {
          truncated = true
          return
        }
        if (e.name.startsWith('.')) continue
        const id = rel ? `${rel}/${e.name}` : e.name
        if (e.isDirectory()) {
          if (depth < MAX_DEPTH && !SKIPPED_DIRS.has(e.name)) await walk(path.join(dir, e.name), id, depth + 1)
        } else if (e.isFile() && isNoteName(e.name)) {
          files.push({ abs: path.join(dir, e.name), id })
        }
      }
    }
    await walk(root, '', 0)
    return { files, truncated }
  }

  private async entryOf(file: { abs: string; id: string }): Promise<Entry | null> {
    let st: import('node:fs').Stats
    try {
      st = await stat(file.abs)
    } catch {
      return null
    }
    const hit = this.cache.get(file.abs)
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.entry
    let text = ''
    try {
      text = await readHead(file.abs, READ_FOR_LIST_BYTES)
    } catch {
      return null // unreadable just now (a file that is still syncing): shown at the next refresh
    }
    const slash = file.id.lastIndexOf('/')
    const base = file.id.slice(slash + 1)
    const entry: Entry = {
      id: file.id,
      name: base.slice(0, base.length - path.extname(base).length),
      folder: slash < 0 ? '' : file.id.slice(0, slash),
      mtimeMs: st.mtimeMs,
      size: st.size,
      preview: text.slice(0, NOTES_FOLDER_PREVIEW_CHARS),
      more: st.size > READ_FOR_LIST_BYTES || text.length > NOTES_FOLDER_PREVIEW_CHARS,
      tags: extractTags(text).slice(0, 40),
      lower: `${file.id}\n${text}`.toLocaleLowerCase(),
    }
    this.cache.set(file.abs, { mtimeMs: st.mtimeMs, size: st.size, entry })
    return entry
  }

  /** The notes, newest change first; `query` matches the name, the folder and the text, `tags` must all be there */
  async list(query = '', tags: string[] = []): Promise<FolderNoteList> {
    const { files, truncated } = await this.scan()
    const entries: Entry[] = []
    let next = 0
    const worker = async () => {
      while (next < files.length) {
        const entry = await this.entryOf(files[next++])
        if (entry) entries.push(entry)
      }
    }
    await Promise.all(Array.from({ length: Math.min(STAT_CONCURRENCY, files.length) }, worker))
    const alive = new Set(files.map((f) => f.abs))
    for (const key of this.cache.keys()) if (!alive.has(key)) this.cache.delete(key)

    entries.sort((a, b) => b.mtimeMs - a.mtimeMs || a.id.localeCompare(b.id))
    const counts = new Map<string, number>()
    for (const e of entries) for (const t of e.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
    const q = query.trim().toLocaleLowerCase()
    const want = tags.map(normalizeTag)
    const matching = entries.filter((e) => (!q || e.lower.includes(q)) && want.every((t) => e.tags.includes(t)))
    return {
      notes: matching.slice(0, NOTES_FOLDER_LIST_LIMIT).map(({ lower: _lower, ...note }) => note),
      total: matching.length,
      truncated,
      tags: [...counts]
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)),
    }
  }

  async read(id: unknown): Promise<{ text: string; mtimeMs: number }> {
    const abs = await this.resolve(id)
    const st = await stat(abs)
    if (!st.isFile() || st.size > MAX_NOTE_BYTES) throw new Error('This file is too big to be a note')
    return { text: await readHead(abs, MAX_NOTE_BYTES), mtimeMs: st.mtimeMs }
  }

  /**
   * Replaces the text of a note. With `expectedMtimeMs` the write is refused when the file changed since it was read
   * (iA Writer or another device saved it meanwhile): the caller asks the user. Written to a temporary file and moved
   * into place, so a sync never sees a half-written note.
   */
  async write(id: unknown, text: string, expectedMtimeMs?: number): Promise<FolderNoteWrite> {
    const abs = await this.resolve(id)
    const current = await stat(abs)
    if (expectedMtimeMs !== undefined && Math.abs(current.mtimeMs - expectedMtimeMs) > 1) {
      return { ok: false, conflict: true, mtimeMs: current.mtimeMs }
    }
    if (Buffer.byteLength(text) > MAX_NOTE_BYTES) throw new Error('The note is too long')
    await writeAtomic(abs, text)
    return { ok: true, mtimeMs: (await stat(abs)).mtimeMs }
  }

  /**
   * A new note named after its first line, or after `fileBase` when given (the caller's own name, such as a Latin one
   * for a saved answer); an existing name gets a number. Returns the id.
   */
  async create(text: string, folder = '', fileBase = ''): Promise<string> {
    const root = await this.realRoot()
    const dir = folder ? path.dirname(await this.resolve(`${folder}/x${NOTES_FOLDER_NEW_EXTENSION}`, false)) : root
    await mkdir(dir, { recursive: false }).catch((e) => {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    })
    const given = safeTitle(fileBase, 120).replace(/[. ]+$/, '')
    const base = given || fileNameFor(text)
    // a given name keeps to the dash of its own style ("plan-2"), a name made of a first line takes " 2"
    const joint = given ? '-' : ' '
    for (let n = 1; n < 1000; n++) {
      const name = `${base}${n > 1 ? `${joint}${n}` : ''}${NOTES_FOLDER_NEW_EXTENSION}`
      const abs = path.join(dir, name)
      try {
        // `wx`: never over an existing file, also when another device made it a moment ago
        const handle = await open(abs, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o644)
        try {
          await handle.writeFile(text.endsWith('\n') ? text : `${text}\n`)
        } finally {
          await handle.close()
        }
        return path.relative(root, abs).split(path.sep).join('/')
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      }
    }
    throw new Error('Could not find a free name for the note')
  }

  /**
   * Renames a note: `name` is its new title (the extension stays). Refuses a name that is taken, never overwrites.
   * Returns the new id.
   */
  async rename(id: unknown, name: unknown): Promise<string> {
    if (typeof name !== 'string') throw new Error('No name')
    const abs = await this.resolve(id)
    const clean = safeTitle(name, 120)
    if (!clean) throw new Error('The name is empty')
    const ext = path.extname(abs)
    // a name typed with the extension of a note file keeps it once, not twice
    const base = clean.toLowerCase().endsWith(ext.toLowerCase()) ? clean.slice(0, clean.length - ext.length) : clean
    if (!base.trim() || base.startsWith('.')) throw new Error('The name is not allowed')
    const target = path.join(path.dirname(abs), `${base}${ext}`)
    if (target === abs) return String(id)
    const taken = await lstat(target).then(
      (st) => st,
      () => null
    )
    // the same file under another spelling (a change of case on a case-insensitive disk) is not "taken"
    if (taken && !(await sameFile(abs, target))) throw new Error('A note with this name already exists')
    await rename(abs, target)
    const root = await this.realRoot()
    return path.relative(root, target).split(path.sep).join('/')
  }

  /** Moves a note to the trash (never deletes it for good); `trash` is Electron's shell.trashItem */
  async remove(id: unknown, trash: (abs: string) => Promise<void>): Promise<void> {
    await trash(await this.resolve(id))
  }
}

async function readHead(file: string, maxBytes: number): Promise<string> {
  const handle = await open(file, 'r')
  try {
    const buf = new Uint8Array(maxBytes)
    const { bytesRead } = await handle.read(buf, 0, maxBytes, 0)
    // a multi-byte character cut at the end is dropped by the decoder
    return new TextDecoder()
      .decode(buf.subarray(0, bytesRead))
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n')
  } finally {
    await handle.close()
  }
}

async function writeAtomic(abs: string, text: string): Promise<void> {
  const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.rebox-${process.pid}.tmp`)
  try {
    const handle = await open(tmp, 'w', 0o644)
    try {
      await handle.writeFile(text)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(tmp, abs)
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw e
  }
}

async function sameFile(a: string, b: string): Promise<boolean> {
  try {
    const [x, y] = await Promise.all([stat(a), stat(b)])
    return x.ino === y.ino && x.dev === y.dev
  } catch {
    return false
  }
}

/** Text safe as a file name on every system: no separators or reserved marks, no dots in front, cut at `max` */
export function safeTitle(text: string, max: number): string {
  return (
    text
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is taken out
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[.\s]+/, '')
      .slice(0, max)
      .trim()
  )
}

/** A file name for a note: its first line without Markdown marks and #tags, safe on every system */
export function fileNameFor(text: string, now = new Date()): string {
  const line = text.split('\n').find((l) => l.replace(/[#\s]/g, '') !== '') ?? ''
  const title = line
    .replace(/^\s*(#{1,6}\s+|[-*+>]\s+|\d+[.)]\s+)/, '')
    .replace(/(^|\s)#[\p{L}\p{N}_][\p{L}\p{N}_\-/]*/gu, ' ')
    .replace(/[*_`~[\]()]/g, '')
  const safe = safeTitle(title, 60)
  if (safe) return safe
  const p = (n: number) => String(n).padStart(2, '0')
  return `Note ${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}.${p(now.getMinutes())}`
}
