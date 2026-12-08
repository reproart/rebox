import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import type { KiwixStatus, ZimBook } from '../../shared/zim'
import { downloadAsset } from '../update-check'
import { getLogger } from '../util'
import { decodeEntities } from './reader'

export type { KiwixStatus, ZimBook }

/**
 * kiwix-serve for ZIM libraries (Wikipedia, MedlinePlus, DevDocs… from library.kiwix.org).
 * The official static build is downloaded on request into userData/kiwix and checked against a
 * pinned SHA-256; a kiwix-serve already on PATH is used when there is no download. The server
 * listens on 127.0.0.1 on a free port, serves exactly the configured files, and is restarted when
 * that list changes and stopped with the app.
 */

const log = getLogger('zim:kiwix')
const execFileAsync = promisify(execFile)

const RELEASES = 'https://download.kiwix.org/release/kiwix-tools'
/** pinned builds; sha256 computed from the downloads (the server publishes only .md5) */
const BUILDS: Record<string, { file: string; sha256: string; size: number }> = {
  'linux-arm64': {
    file: 'kiwix-tools_linux-aarch64-3.8.2.tar.gz',
    sha256: 'a9898fc5363437327350db669bbc03dcc7ecfd498dae727d7184bebe77019514',
    size: 20507463,
  },
  'linux-x64': {
    file: 'kiwix-tools_linux-x86_64-3.8.2.tar.gz',
    sha256: 'b0ae98dd344aa0469a15ab42feff6d5aafb79541a82fb4e2647c74b073123815',
    size: 21661067,
  },
  'darwin-arm64': {
    file: 'kiwix-tools_macos-arm64-3.8.2.tar.gz',
    sha256: '5c64d43176627e558a117146b02ea36b7da2b0cd3a332cbff075cde05d9585f9',
    size: 10283222,
  },
  'darwin-x64': {
    file: 'kiwix-tools_macos-x86_64-3.8.2.tar.gz',
    sha256: 'ae341280e97ad5902e7a4282a24340eac7d7061c267661c0ef2a88a34547f247',
    size: 10817537,
  },
  // no Windows ARM build: the x64 one runs under emulation
  'win32-x64': {
    file: 'kiwix-tools_win-x86_64-3.8.1.zip',
    sha256: 'fcd01ed2b93e9a68632c7863c83b9f66bf64406a66357be1df7b8b75596f3e45',
    size: 18301924,
  },
  'win32-arm64': {
    file: 'kiwix-tools_win-x86_64-3.8.1.zip',
    sha256: 'fcd01ed2b93e9a68632c7863c83b9f66bf64406a66357be1df7b8b75596f3e45',
    size: 18301924,
  },
}

const EXE = process.platform === 'win32' ? 'kiwix-serve.exe' : 'kiwix-serve'

function kiwixDir() {
  return path.join(app.getPath('userData'), 'kiwix')
}

function build() {
  return BUILDS[`${process.platform}-${process.arch}`]
}

async function systemKiwixServe(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(process.platform === 'win32' ? 'where' : 'which', ['kiwix-serve'])
    return stdout.split(/\r?\n/)[0]?.trim() || null
  } catch {
    return null
  }
}

async function kiwixServePath(): Promise<{ path: string; source: 'downloaded' | 'system' } | null> {
  const own = path.join(kiwixDir(), EXE)
  if (existsSync(own)) return { path: own, source: 'downloaded' }
  const system = await systemKiwixServe()
  return system ? { path: system, source: 'system' } : null
}

let download: { received: number; total: number; abort: AbortController } | null = null
let lastError: string | undefined

export async function getKiwixStatus(): Promise<KiwixStatus> {
  const supported = !!build()
  if (download) return { state: 'downloading', received: download.received, total: download.total, supported }
  const found = await kiwixServePath()
  if (found) return { state: 'installed', source: found.source, supported }
  return lastError ? { state: 'error', error: lastError, supported } : { state: 'not-installed', supported }
}

/** Downloads and unpacks kiwix-serve; resolves when done (status is polled meanwhile) */
export async function downloadKiwix(): Promise<void> {
  const b = build()
  if (!b) throw new Error(`No kiwix-serve build for ${process.platform}-${process.arch}`)
  if (download) return
  download = { received: 0, total: b.size, abort: new AbortController() }
  lastError = undefined
  const dir = kiwixDir()
  const work = `${dir}.download`
  try {
    await rm(work, { recursive: true, force: true })
    await mkdir(work, { recursive: true })
    const archive = path.join(work, b.file)
    await downloadAsset(
      (url, init) => fetch(url, { ...init, signal: download?.abort.signal }),
      { name: b.file, url: `${RELEASES}/${b.file}`, size: b.size, sha256: b.sha256 },
      archive,
      (p) => {
        if (download) download.received = p.transferred
      }
    )
    // (downloadAsset checked the pinned sha256) tar unpacks .tar.gz everywhere and .zip on Windows 10+ (bsdtar)
    await execFileAsync('tar', ['-xf', archive, '-C', work])
    await rm(archive, { force: true })
    // Linux/macOS archives have a top folder; the Windows zip is flat (kiwix-serve.exe + ICU DLLs)
    const entries = await readdir(work)
    const inner = entries.length === 1 && (await stat(path.join(work, entries[0]))).isDirectory()
    const source = inner ? path.join(work, entries[0]) : work
    if (!existsSync(path.join(source, EXE))) throw new Error(`${EXE} not found in ${b.file}`)
    if (process.platform !== 'win32') await chmod(path.join(source, EXE), 0o755)
    await stopKiwix()
    await rm(dir, { recursive: true, force: true })
    await rename(source, dir)
    await rm(work, { recursive: true, force: true })
    log.info(`kiwix-serve installed to ${dir}`)
  } catch (e) {
    await rm(work, { recursive: true, force: true }).catch(() => undefined)
    if (!download?.abort.signal.aborted) {
      lastError = e instanceof Error ? e.message : String(e)
      log.error('kiwix download failed', e)
    }
  } finally {
    download = null
  }
}

export function cancelKiwixDownload() {
  download?.abort.abort()
}

// ---------- the server ----------

let server: { child: ChildProcess; base: string; files: string[]; books: ZimBook[] } | null = null
let starting: Promise<{ base: string; books: ZimBook[] }> | null = null

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer()
    s.unref()
    s.on('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      s.close(() => resolve(port))
    })
  })
}

/** Snapshot date: the catalog's own date, else one in the file name (wikipedia_en_all_2024-05) */
export function snapshotDate(updated: string, id: string): string {
  const fromFile = /(\d{4})-(\d{2})(?:-(\d{2}))?(?!\d)/.exec(id)
  if (fromFile) return fromFile[3] ? fromFile[0] : `${fromFile[1]}-${fromFile[2]}`
  return /^\d{4}-\d{2}-\d{2}/.exec(updated)?.[0] ?? ''
}

function parseCatalog(xml: string, files: string[]): ZimBook[] {
  const books: ZimBook[] = []
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1]
    const get = (name: string) =>
      decodeEntities(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(e)?.[1]?.trim() ?? '')
    const id = /href="\/content\/([^"/]+)"/.exec(e)?.[1]
    if (!id) continue
    const file = files.find((f) => path.basename(f, path.extname(f)) === id) ?? ''
    books.push({
      id,
      file,
      title: get('title'),
      description: get('summary'),
      language: get('language'),
      date: snapshotDate(get('updated'), id),
      articleCount: Number(get('articleCount')) || 0,
      fullText: /_ftindex:yes/.test(get('tags')),
    })
  }
  return books
}

/** A running kiwix-serve with exactly these ZIM files (started or restarted as needed) */
export async function ensureKiwix(files: string[]): Promise<{ base: string; books: ZimBook[] }> {
  const wanted = files.filter((f) => existsSync(f)).sort()
  if (wanted.length === 0)
    throw new Error('No ZIM files are added. Add one in Settings → Knowledge Base → ZIM libraries.')
  if (server && server.child.exitCode === null && JSON.stringify(server.files) === JSON.stringify(wanted)) {
    return server
  }
  if (starting) await starting.catch(() => undefined)
  if (server && server.child.exitCode === null && JSON.stringify(server.files) === JSON.stringify(wanted)) {
    return server
  }
  starting = (async () => {
    await stopKiwix()
    const exe = await kiwixServePath()
    if (!exe) throw new Error('kiwix-serve is not installed. Download it in Settings → Knowledge Base → ZIM libraries.')
    const port = await freePort()
    const child = spawn(exe.path, ['--address=127.0.0.1', `--port=${port}`, ...wanted], {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    })
    let stderr = ''
    child.stderr?.on('data', (d) => {
      stderr = `${stderr}${d}`.slice(-2000)
    })
    const base = `http://127.0.0.1:${port}`
    const deadline = Date.now() + 20_000
    let catalog = ''
    while (!catalog) {
      if (child.exitCode !== null) throw new Error(`kiwix-serve exited: ${stderr.trim() || `code ${child.exitCode}`}`)
      if (Date.now() > deadline) {
        child.kill()
        throw new Error('kiwix-serve did not start in 20 s')
      }
      try {
        const res = await fetch(`${base}/catalog/v2/entries?count=-1`, { signal: AbortSignal.timeout(2000) })
        if (res.ok) catalog = await res.text()
      } catch {
        await new Promise((r) => setTimeout(r, 200))
      }
    }
    const books = parseCatalog(catalog, wanted)
    server = { child, base, files: wanted, books }
    child.on('exit', (code) => {
      log.info(`kiwix-serve exited (${code})`)
      if (server?.child === child) server = null
    })
    log.info(`kiwix-serve on ${base} with ${books.length} book(s)`)
    return { base, books }
  })()
  try {
    return await starting
  } finally {
    starting = null
  }
}

export async function stopKiwix() {
  const s = server
  server = null
  if (!s || s.child.exitCode !== null) return
  await new Promise<void>((resolve) => {
    s.child.once('exit', () => resolve())
    s.child.kill()
    setTimeout(resolve, 2000)
  })
}
