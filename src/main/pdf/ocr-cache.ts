import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'

/**
 * Recognized pages kept on disk, one small file per page:
 *   <dir>/<sha256 of the PDF>/<model key>/<page>.txt
 * A PDF that is recognized again (re-indexed, attached twice, a run that was interrupted or failed
 * on page 25 of 40) costs nothing for the pages that are already there. The key holds the file's
 * content, the model and the prompt version, so another model or a changed prompt starts afresh.
 * The folder is pruned by age and size, and only used when a directory was set (setOcrCacheDir).
 */

/** Bump when the recognition prompt changes: old text was made by another prompt */
export const OCR_PROMPT_VERSION = 1
const MAX_AGE_MS = 30 * 24 * 3600 * 1000
const MAX_BYTES = 500 * 1024 * 1024

let cacheDir: string | null = null
let pruned = false

/** Where recognized pages are kept (the main process sets it at start); unset means no disk cache */
export function setOcrCacheDir(dir: string | null) {
  cacheDir = dir
  pruned = false
}

const hashes = new Map<string, string>()

/** sha256 of the file's content, remembered while the file stays as it is */
export async function hashFile(filePath: string): Promise<string> {
  const info = await stat(filePath)
  const memo = `${filePath}:${info.size}:${info.mtimeMs}`
  const known = hashes.get(memo)
  if (known) return known
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Uint8Array)
  const digest = hash.digest('hex')
  hashes.set(memo, digest)
  if (hashes.size > 50) hashes.delete(hashes.keys().next().value as string)
  return digest
}

export interface PageCache {
  get(page: number): Promise<string | undefined>
  set(page: number, text: string): Promise<void>
}

/** The page cache of this file for this model, or null when there is no cache folder or no model id */
export async function openPageCache(
  filePath: string,
  model: { name?: string; modelId?: string }
): Promise<PageCache | null> {
  if (!cacheDir || !model.modelId) return null
  try {
    const modelKey = createHash('sha256')
      .update(`${model.name ?? ''}\n${model.modelId}\nv${OCR_PROMPT_VERSION}`)
      .digest('hex')
      .slice(0, 16)
    const fileDir = path.join(cacheDir, await hashFile(filePath))
    const dir = path.join(fileDir, modelKey)
    void pruneOnce()
    // the file's folder is touched when used, so pruning by age removes what nobody comes back to
    void utimes(fileDir, new Date(), new Date()).catch(() => undefined)
    return {
      async get(page) {
        try {
          return await readFile(path.join(dir, `${page}.txt`), 'utf8')
        } catch {
          return undefined
        }
      },
      async set(page, text) {
        try {
          await mkdir(dir, { recursive: true })
          // written whole under a temporary name, so a crash never leaves half a page
          const target = path.join(dir, `${page}.txt`)
          await writeFile(`${target}.tmp`, text, 'utf8')
          await rename(`${target}.tmp`, target)
        } catch {
          // a cache that cannot be written is only a missing cache
        }
      },
    }
  } catch {
    return null
  }
}

async function folderSize(dir: string): Promise<number> {
  let total = 0
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    total += entry.isDirectory() ? await folderSize(p) : (await stat(p)).size
  }
  return total
}

/** Removes files not used for a month, then the least recently used ones while the cache is over its size */
export async function pruneOcrCache(dir = cacheDir, now = Date.now(), maxBytes = MAX_BYTES): Promise<void> {
  if (!dir) return
  const entries: { dir: string; used: number; size: number }[] = []
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const p = path.join(dir, name)
    try {
      const info = await stat(p)
      if (!info.isDirectory()) continue
      if (now - info.mtimeMs > MAX_AGE_MS) {
        await rm(p, { recursive: true, force: true })
        continue
      }
      entries.push({ dir: p, used: info.mtimeMs, size: await folderSize(p) })
    } catch {
      // gone meanwhile
    }
  }
  let total = entries.reduce((sum, e) => sum + e.size, 0)
  for (const e of entries.sort((a, b) => a.used - b.used)) {
    if (total <= maxBytes) break
    await rm(e.dir, { recursive: true, force: true })
    total -= e.size
  }
}

function pruneOnce() {
  if (pruned) return
  pruned = true
  void pruneOcrCache().catch(() => undefined)
}
