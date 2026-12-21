import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'

export interface BookFile {
  path: string
  /** the file name without its folder and extension */
  name: string
  /** the folder inside the scanned one ('' for the top) */
  folder: string
  size: number
  mtimeMs: number
}

const EXTENSIONS = new Set(['.epub', '.pdf'])
const MAX_FILES = 3000
const MAX_DEPTH = 5
/** folders that hold no books of the reader's */
const SKIP = new Set(['node_modules', '.git'])

/** The books of a folder, with those of its folders (not the hidden ones), by name; at most 3000 */
export async function scanBooks(root: string): Promise<{ files: BookFile[]; truncated: boolean }> {
  const st = await stat(root)
  if (!st.isDirectory()) throw new Error('This is not a folder')
  const files: BookFile[] = []
  let truncated = false
  const walk = async (dir: string, depth: number) => {
    if (truncated) return
    let entries: import('node:fs').Dirent[]
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (truncated) return
      if (entry.name.startsWith('.') || entry.name.startsWith('~')) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH && !SKIP.has(entry.name)) await walk(full, depth + 1)
      } else if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        if (files.length >= MAX_FILES) {
          truncated = true
          return
        }
        let info: import('node:fs').Stats
        try {
          info = await stat(full)
        } catch {
          continue
        }
        files.push({
          path: full,
          name: path.basename(entry.name, path.extname(entry.name)),
          folder: path.relative(root, dir).split(path.sep).join('/'),
          size: info.size,
          mtimeMs: info.mtimeMs,
        })
      }
    }
  }
  await walk(root, 0)
  return { files: files.sort((a, b) => a.name.localeCompare(b.name)), truncated }
}
