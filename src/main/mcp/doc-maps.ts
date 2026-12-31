import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  isStale,
  MAP_MAX_CHARS,
  MAPS_DIR,
  MAPS_LISTED_MAX,
  type MapHeader,
  type MapListed,
  type MapReadResult,
  type MapWriteResult,
  mapFileName,
  parseMap,
  renderMap,
} from '../../shared/doc-maps'
import type { FolderSandbox } from './files-server'

/**
 * The file side of the Core document maps (see shared/doc-maps.ts). A document is named as the Files tools name it; the
 * map goes only to `<its shared folder>/.rebox/maps/`, in a fixed form and a bounded size, which is why it needs no
 * question for every write: nothing else can be written this way. The folder must be one where the user let the Files
 * tools change files.
 */

const posix = (p: string) => p.split(path.sep).join('/')

interface Located {
  root: string
  real: string
  rel: string
}

function locate(sandbox: FolderSandbox, source: string, mustExist: boolean): Located {
  const real = sandbox.resolveSync(source, mustExist)
  const root = sandbox.roots.find((r) => sandbox.contains(real) && (real === r || real.startsWith(r + path.sep)))
  if (!root) throw new Error(`Not in a shared folder: ${source}`)
  return { root, real, rel: posix(path.relative(root, real)) }
}

async function statOf(file: string): Promise<{ size: number; mtimeMs: number } | null> {
  try {
    const s = await fs.stat(file)
    return s.isFile() ? { size: s.size, mtimeMs: s.mtimeMs } : null
  } catch {
    return null
  }
}

export async function writeDocMap(
  sandbox: FolderSandbox,
  canWrite: (root: string) => boolean,
  source: string,
  body: string,
  now = Date.now()
): Promise<MapWriteResult> {
  try {
    const { root, real, rel } = locate(sandbox, source, true)
    if (rel.startsWith('.rebox/')) return { ok: false, error: 'That is a map itself, not a document.' }
    if (!canWrite(root)) {
      return {
        ok: false,
        error: 'The user has not allowed changing files in that folder (Settings → Tools (MCP) → Files).',
      }
    }
    const text = body.trim()
    if (!text) return { ok: false, error: 'The map is empty.' }
    if (text.length > MAP_MAX_CHARS) {
      return {
        ok: false,
        error: `The map is too long (${text.length} characters; at most ${MAP_MAX_CHARS}). A map is a few lines for each part, not a copy of the document.`,
      }
    }
    const stat = await statOf(real)
    if (!stat) return { ok: false, error: 'The source is not a file.' }
    const header: MapHeader = { source: rel, size: stat.size, mtimeMs: stat.mtimeMs, made: new Date(now).toISOString() }
    // the map's place is checked like any path: a link that leads out of the folder is refused
    const target = sandbox.resolveSync(path.join(root, MAPS_DIR, mapFileName(rel)), false)
    await fs.mkdir(path.dirname(target), { recursive: true })
    // unique per write: two agents (or an agent and the chat) can write the same document's map at once
    const tmp = `${target}.tmp-${process.pid}-${crypto.randomUUID().slice(0, 8)}`
    await fs.writeFile(tmp, renderMap(header, text), 'utf8')
    await fs.rename(tmp, target)
    return { ok: true, map: posix(path.relative(root, target)), source: rel, chars: text.length }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export async function readDocMap(sandbox: FolderSandbox, source: string): Promise<MapReadResult> {
  try {
    const { root, real, rel } = locate(sandbox, source, false)
    let raw: string
    try {
      raw = await fs.readFile(sandbox.resolveSync(path.join(root, MAPS_DIR, mapFileName(rel)), false), 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { exists: false, source: rel }
      throw e
    }
    const { header, body } = parseMap(raw)
    if (!header) return { exists: false, source: rel, error: 'The map file is damaged.' }
    const now = await statOf(real)
    const stale = isStale(header, now)
    return {
      exists: true,
      source: rel,
      made: header.made,
      stale,
      ...(stale ? { reason: now ? 'The document has changed since the map was made.' : 'The document is gone.' } : {}),
      map: body,
    }
  } catch (e) {
    return { exists: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** A document a map names must be inside its shared folder: a map edited by hand can name any path */
function insideSource(source: string): boolean {
  if (!source || path.isAbsolute(source)) return false
  return !source.split('/').some((part) => part === '..')
}

export async function listDocMaps(sandbox: FolderSandbox): Promise<MapListed[]> {
  const out: MapListed[] = []
  for (const root of sandbox.roots) {
    let names: string[] = []
    try {
      names = (await fs.readdir(path.join(root, MAPS_DIR))).filter((n) => n.endsWith('.md'))
    } catch {
      continue
    }
    for (const name of names) {
      if (out.length >= MAPS_LISTED_MAX) return out
      try {
        const { header, body } = parseMap(await fs.readFile(path.join(root, MAPS_DIR, name), 'utf8'))
        if (!header) continue
        if (!insideSource(header.source)) continue
        out.push({
          source: header.source,
          made: header.made,
          stale: isStale(header, await statOf(path.join(root, ...header.source.split('/')))),
          chars: body.length,
        })
      } catch {
        // an unreadable file is not a map
      }
    }
  }
  return out.sort((a, b) => b.made.localeCompare(a.made))
}
