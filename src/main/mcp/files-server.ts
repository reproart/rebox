import { type Dirent, existsSync, readFileSync, realpathSync, type Stats } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { createTwoFilesPatch } from 'diff'
import { z } from 'zod'
import { isEpubFilePath, isOfficeFilePath } from '../../shared/file-extensions'
import {
  FILES_DIFF_TOOLS,
  FILES_UNDO_META_KEY,
  type FilesChangePreview,
  type FilesUndoInfo,
} from '../../shared/mcp-files'
import { parseFile } from '../file-parser'
import type { PdfOcrOptions } from '../pdf/ocr'
import {
  compareFolders,
  detectFileKind,
  detectKind,
  extensionMismatch,
  findDuplicates,
  isImagePath,
  isZipPath,
  listZip,
  readZipEntry,
  sha256File,
} from './file-inspect'
import type { FilesUndo } from './files-undo'
import { runScript, SCRIPT_TIMEOUT_MS } from './script-runner'
import { registerStrictTool } from './tool-args'

/**
 * Built-in "Files" MCP server (see src/shared/mcp-files.ts): reads, searches and, when allowed,
 * edits files in the folders the user picked in Settings → Tools (MCP). Every path is resolved through
 * realpath and must stay inside one of those folders, so `..` and symlinks can't lead out.
 * There is no delete tool. Images are read through the OCR model, ZIP archives can be listed and
 * read from, and files or folders compared (file-inspect.ts). Read tools are annotated readOnlyHint (approved automatically by
 * default); write tools go through the usual tool approval dialog.
 */

/** Characters returned by one read_file call; the rest is paged with offset/limit */
export const MAX_READ_CHARS = 50_000
const MAX_LIST_ENTRIES = 1000
const MAX_SEARCH_RESULTS = 200
const MAX_SEARCH_VISITED = 20_000
const MAX_CONTENT_SEARCH_BYTES = 2 * 1024 * 1024
const MAX_MATCHES_PER_FILE = 5
const MAX_SEARCH_OUTPUT_CHARS = 30_000
/** A regular expression from the model runs with a time limit, so a catastrophic one can't hang the app */
const REGEX_TIMEOUT_MS = 1000
const MAX_TEXT_FILE_BYTES = 20 * 1024 * 1024
/** get_file_info hashes files up to this size; hashing is quick, but not free */
const MAX_HASH_BYTES = 2 * 1024 * 1024 * 1024
const MAX_ZIP_LISTED = 1000
const MAX_DUPLICATE_GROUPS = 100
const MAX_COMPARE_LISTED = 300
const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', '.cache'])

const caseInsensitiveFs = process.platform === 'win32' || process.platform === 'darwin'
const norm = (p: string) => (caseInsensitiveFs ? p.toLowerCase() : p)

export class FolderSandbox {
  private constructor(readonly roots: string[]) {}

  /** Folders that don't exist (any more) are skipped */
  static async create(folders: string[]): Promise<FolderSandbox> {
    const roots: string[] = []
    for (const folder of folders) {
      try {
        const real = await fs.realpath(folder)
        if ((await fs.stat(real)).isDirectory() && !roots.includes(real)) roots.push(real)
      } catch {
        // missing folder: nothing to share
      }
    }
    return new FolderSandbox(roots)
  }

  contains(real: string): boolean {
    const p = norm(real)
    return this.roots.some((root) => {
      const r = norm(root)
      return p === r || p.startsWith(r.endsWith(path.sep) ? r : r + path.sep)
    })
  }

  /**
   * Absolute real path for `input` (absolute, `~/…`, or relative to a shared folder), checked to be
   * inside a shared folder. A path that doesn't exist yet is resolved through its nearest existing
   * ancestor, so a new file can't be created behind a symlink that points outside.
   */
  // biome-ignore lint/suspicious/useAwait: async so that a refused path becomes a rejected promise
  async resolve(input: string, mustExist: boolean): Promise<string> {
    return this.resolveSync(input, mustExist)
  }

  /** Same as resolve, for synchronous callers (run_script's host functions) */
  resolveSync(input: string, mustExist: boolean): string {
    if (this.roots.length === 0) throw new Error('No folders are shared with Rebox. Ask the user to add one.')
    const trimmed = input.trim()
    let abs: string
    if (trimmed === '~' || trimmed.startsWith('~/')) abs = path.join(os.homedir(), trimmed.slice(1))
    else if (path.isAbsolute(trimmed)) abs = path.resolve(trimmed)
    else abs = this.resolveRelative(trimmed)

    let existing = abs
    const rest: string[] = []
    let real: string | null = null
    while (real === null) {
      try {
        real = realpathSync(existing)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
        if (mustExist) throw new Error(`Not found: ${input}`)
        const parent = path.dirname(existing)
        if (parent === existing) throw new Error(`Not found: ${input}`)
        rest.unshift(path.basename(existing))
        existing = parent
      }
    }
    const resolved = path.join(real, ...rest)
    if (!this.contains(resolved)) {
      throw new Error(
        `Access denied: ${input} is outside the shared folders (${this.roots.join(', ')}). Ask the user to share that folder in Settings → Tools (MCP) → Files, or use the Shell tools if they are turned on.`
      )
    }
    return resolved
  }

  /** A relative path belongs to the shared folder where it exists, or to the first one */
  private resolveRelative(rel: string): string {
    for (const root of this.roots) {
      const candidate = path.resolve(root, rel)
      if (existsSync(candidate)) return candidate
    }
    return path.resolve(this.roots[0], rel)
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

async function looksBinary(file: string): Promise<boolean> {
  const handle = await fs.open(file, 'r')
  try {
    const sample = new Uint8Array(8192)
    const { bytesRead } = await handle.read(sample, 0, sample.length, 0)
    return sample.subarray(0, bytesRead).includes(0)
  } finally {
    await handle.close()
  }
}

const isDocument = (file: string) =>
  file.toLowerCase().endsWith('.pdf') || isOfficeFilePath(file) || isEpubFilePath(file)

/** Picks lines [offset, offset+limit) and stops at MAX_READ_CHARS, telling the model how to go on */
export function pageText(text: string, offset = 1, limit?: number): string {
  const lines = text.split('\n')
  const start = Math.max(1, Math.floor(offset)) - 1
  if (start >= lines.length && lines.length > 0) {
    return `[The file has ${lines.length} lines; offset ${offset} is past the end.]`
  }
  const end = limit ? Math.min(lines.length, start + Math.max(1, Math.floor(limit))) : lines.length
  const out: string[] = []
  let chars = 0
  let i = start
  for (; i < end; i++) {
    if (chars + lines[i].length > MAX_READ_CHARS && out.length > 0) break
    out.push(lines[i].length > MAX_READ_CHARS ? `${lines[i].slice(0, MAX_READ_CHARS)}…` : lines[i])
    chars += lines[i].length + 1
  }
  let result = out.join('\n')
  if (start > 0 || i < lines.length) {
    result += `\n\n[Lines ${start + 1}–${i} of ${lines.length}.${i < lines.length ? ` Call read_file with offset=${i + 1} to continue.` : ''}]`
  }
  return result
}

function globToRegExp(pattern: string): RegExp {
  if (!/[*?]/.test(pattern)) {
    return new RegExp(pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&'), 'i')
  }
  const body = pattern
    .split('')
    .map((c) => (c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
    .join('')
  return new RegExp(`^${body}$`, 'i')
}

type ToolResult = {
  content: { type: 'text'; text: string }[]
  isError?: boolean
  _meta?: Record<string, unknown>
}
const ok = (text: string): ToolResult => ({ content: [{ type: 'text', text }] })

function withUndo(text: string, undo: FilesUndoInfo | FilesUndoInfo[] | null, isError = false): ToolResult {
  const list = Array.isArray(undo) ? undo : undo ? [undo] : []
  const result: ToolResult = { ...ok(text), ...(isError ? { isError: true } : {}) }
  // one change stays a plain object, as it always was
  if (list.length) result._meta = { [FILES_UNDO_META_KEY]: list.length === 1 ? list[0] : list }
  return result
}

async function run(fn: () => Promise<string | ToolResult>): Promise<ToolResult> {
  try {
    const result = await fn()
    return typeof result === 'string' ? ok(result) : result
  } catch (e) {
    return { isError: true, content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }] }
  }
}

export async function createFilesServer(opts: {
  folders: string[]
  allowWrite: boolean
  /** recognizes PDF pages without a text layer (the OCR model from Default Models) */
  pdfOcr?: PdfOcrOptions
  /** keeps what write tools replace, so the user can revert a change */
  undo?: FilesUndo
  /** an image file as text, through the OCR model (absent: images can't be read) */
  readImage?: (file: string) => Promise<string>
}): Promise<McpServer> {
  const sandbox = await FolderSandbox.create(opts.folders)
  const server = new McpServer({ name: 'rebox-files', version: '1.0.0' })
  const readOnly = { readOnlyHint: true, openWorldHint: false }
  const pathArg = z.string().describe('Absolute path, ~/path, or a path relative to a shared folder')

  registerStrictTool(
    server,
    'list_folders',
    {
      description:
        'List the folders the user shared with you. Only files inside them can be read or changed. Start here when you need files.',
      inputSchema: {},
      annotations: readOnly,
    },
    () =>
      run(async () =>
        sandbox.roots.length
          ? `Shared folders${opts.allowWrite ? '' : ' (read-only)'}:\n${sandbox.roots.join('\n')}`
          : 'No folders are shared. Ask the user to add one in Settings → Tools (MCP) → Files.'
      )
  )

  registerStrictTool(
    server,
    'list_directory',
    {
      description: 'List files and subfolders of a folder, with sizes.',
      inputSchema: { path: pathArg },
      annotations: readOnly,
    },
    ({ path: p }) =>
      run(async () => {
        const dir = await sandbox.resolve(p, true)
        const entries = await fs.readdir(dir, { withFileTypes: true })
        entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
        const shown = entries.slice(0, MAX_LIST_ENTRIES)
        const lines = await Promise.all(
          shown.map(async (e: Dirent) => {
            if (e.isDirectory()) return `[DIR]  ${e.name}/`
            if (e.isSymbolicLink()) return `[LINK] ${e.name}`
            const size = await fs
              .stat(path.join(dir, e.name))
              .then((s) => formatSize(s.size))
              .catch(() => '?')
            return `[FILE] ${e.name} (${size})`
          })
        )
        if (entries.length > shown.length) lines.push(`… and ${entries.length - shown.length} more`)
        return `${dir}\n${lines.join('\n') || '(empty)'}`
      })
  )

  registerStrictTool(
    server,
    'read_file',
    {
      description:
        'Read a file as text. Text and code files of any encoding; PDF, Word, Excel, PowerPoint and EPUB are converted to text (scanned PDF pages are recognized when an OCR model is set). Images (PNG, JPEG, GIF, WebP, BMP) go to the OCR model, which transcribes their text and describes charts and diagrams. A ZIP archive is listed; pass entry to read a file inside it. Long files come in pages: use offset (first line, 1-based) and limit (number of lines).',
      inputSchema: {
        path: pathArg,
        offset: z.number().int().min(1).optional().describe('First line to return, 1-based'),
        limit: z.number().int().min(1).optional().describe('How many lines to return'),
        entry: z.string().optional().describe('For a ZIP archive: the path of a file inside it, as listed'),
      },
      annotations: readOnly,
    },
    ({ path: p, offset, limit, entry }) =>
      run(async () => {
        const file = await sandbox.resolve(p, true)
        const stat = await fs.stat(file)
        if (stat.isDirectory()) throw new Error(`${p} is a folder; use list_directory`)
        if (!isDocument(file) && (isZipPath(file) || entry !== undefined)) {
          return pageText(await readZip(file, entry), offset, limit)
        }
        if (isImagePath(file)) {
          if (!opts.readImage) throw new Error(`${p} is an image; images can't be read here`)
          return pageText(
            `[${path.basename(file)}, recognized by the OCR model: small text and numbers can be misread]\n\n${await opts.readImage(file)}`,
            offset,
            limit
          )
        }
        if (!isDocument(file)) {
          if (stat.size > MAX_TEXT_FILE_BYTES) throw new Error(`${p} is too large to read (${formatSize(stat.size)})`)
          if (await looksBinary(file)) {
            const kind = await detectFileKind(file)
            const hint = kind === 'ZIP archive' ? ' Read it as an archive: pass entry, or list it with entry: "".' : ''
            return `${file} is a binary file (${kind}, ${formatSize(stat.size)}); it can't be read as text.${hint}`
          }
        }
        return pageText(await parseFile(file, { pdfOcr: opts.pdfOcr }), offset, limit)
      })
  )

  registerStrictTool(
    server,
    'search_files',
    {
      description:
        'Find files under a folder by name (substring, or a glob like *.md), optionally only those containing some text; then the matching lines are listed with their numbers. Text files only (not PDF or Office). Skips hidden folders and node_modules.',
      inputSchema: {
        path: pathArg,
        pattern: z
          .string()
          .optional()
          .describe('Part of the file name, or a glob such as *.md or report-??.pdf (default: all files)'),
        contains: z
          .string()
          .optional()
          .describe('Only files whose text contains this (case-insensitive); their matching lines are listed'),
        regex: z
          .boolean()
          .optional()
          .describe('Treat contains as a regular expression (JavaScript syntax, case-insensitive), e.g. "TODO|FIXME"'),
        names_only: z
          .boolean()
          .optional()
          .describe('With contains: list only the file names, without the matching lines (shorter for many files)'),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Skip this many files: the next page of a long result (the end of the answer says which)'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_SEARCH_RESULTS)
          .optional()
          .describe(`Files per page (default and most: ${MAX_SEARCH_RESULTS})`),
      },
      annotations: readOnly,
    },
    ({ path: p, pattern, contains, regex, names_only, offset = 0, limit = MAX_SEARCH_RESULTS }) =>
      run(async () => {
        const root = await sandbox.resolve(p, true)
        const nameRe = globToRegExp(pattern?.trim() || '*')
        const matcher = contains ? lineMatcher(contains, regex === true) : null
        const page: string[] = []
        let total = 0 // files that match, counted past the page so the answer can say how many there are
        let lines = 0 // matching lines in all of them
        let chars = 0
        let visited = 0
        let stopped = false // the folder was too big to look at everything
        let cutAt = -1 // the page was cut short by its size: where the next one starts
        const walk = async (dir: string): Promise<void> => {
          let entries: Dirent[]
          try {
            entries = await fs.readdir(dir, { withFileTypes: true })
          } catch {
            return
          }
          entries.sort((a, b) => a.name.localeCompare(b.name))
          for (const e of entries) {
            if (stopped) return
            if (++visited > MAX_SEARCH_VISITED) {
              stopped = true
              return
            }
            const full = path.join(dir, e.name)
            if (e.isDirectory()) {
              if (!e.name.startsWith('.') && !SKIP_DIRS.has(e.name)) await walk(full)
              continue
            }
            if (!e.isFile() || !nameRe.test(e.name)) continue
            let entry = full
            if (matcher) {
              const found = await findInFile(full, matcher)
              if (!found) continue
              lines += found.total
              if (!names_only) entry += found.text
            }
            const at = total++
            if (at < offset || at >= offset + limit || cutAt >= 0) continue
            if (chars + entry.length > MAX_SEARCH_OUTPUT_CHARS && page.length > 0) {
              cutAt = at
              continue
            }
            page.push(entry)
            chars += entry.length + 1
          }
        }
        await walk(root)
        if (total === 0)
          return stopped
            ? 'Nothing found in the part of the folder that was searched (it is too big).'
            : 'Nothing found.'
        if (page.length === 0) return `No files at offset ${offset}: there are ${total}${stopped ? ' or more' : ''}.`
        const next = cutAt >= 0 ? cutAt : offset + page.length
        const more = next < total
        const count = `${total}${stopped ? '+' : ''}`
        // nothing is added when the whole answer fits on the page
        let footer = ''
        if (more || offset > 0 || stopped) {
          footer = `\n— files ${offset + 1}–${offset + page.length} of ${count}${matcher ? `, ${lines} matching lines in all of them` : ''}.`
          if (more) footer += ` Next page: offset=${next}.`
          if (stopped) footer += ' The folder is too big to search whole: narrow the folder, the pattern or the text.'
        }
        return `${page.join('\n')}${footer}`
      })
  )

  registerStrictTool(
    server,
    'get_file_info',
    {
      description:
        'Size, times, SHA-256 and the real type of a file (from its first bytes, so a .pdf that is really an HTML page shows up), or the size and times of a folder.',
      inputSchema: { path: pathArg },
      annotations: readOnly,
    },
    ({ path: p }) =>
      run(async () => {
        const file = await sandbox.resolve(p, true)
        const s: Stats = await fs.stat(file)
        const lines = [
          `path: ${file}`,
          `type: ${s.isDirectory() ? 'folder' : 'file'}`,
          `size: ${formatSize(s.size)} (${s.size} bytes)`,
          `modified: ${s.mtime.toISOString()}`,
          `created: ${s.birthtime.toISOString()}`,
        ]
        if (s.isFile()) {
          const kind = await detectFileKind(file)
          const mismatch = extensionMismatch(file, kind)
          lines.push(`content: ${kind}${mismatch ? ` (warning: ${mismatch})` : ''}`)
          lines.push(
            s.size <= MAX_HASH_BYTES ? `sha256: ${await sha256File(file)}` : 'sha256: not computed (over 2 GB)'
          )
        }
        return lines.join('\n')
      })
  )

  registerStrictTool(
    server,
    'find_duplicates',
    {
      description:
        'Find identical files under a folder (same size and SHA-256), and empty files. Skips hidden folders and node_modules.',
      inputSchema: {
        path: pathArg,
        pattern: z.string().optional().describe('Only files whose name matches: part of the name or a glob like *.pdf'),
      },
      annotations: readOnly,
    },
    ({ path: p, pattern }) =>
      run(async () => {
        const root = await sandbox.resolve(p, true)
        const nameRe = globToRegExp(pattern?.trim() || '*')
        const { groups, empty, scanned, truncated } = await findDuplicates(root, (name) => nameRe.test(name))
        const out = [`${root}: ${scanned} files checked${truncated ? ' (stopped early: too many files)' : ''}`]
        if (!groups.length) out.push('No identical files.')
        groups.slice(0, MAX_DUPLICATE_GROUPS).forEach((g, i) => {
          out.push(`\n${i + 1}. ${g.files.length} identical files, ${formatSize(g.size)} each, sha256 ${g.sha256}`)
          for (const f of g.files) out.push(`   ${f}`)
        })
        if (groups.length > MAX_DUPLICATE_GROUPS)
          out.push(`\n… and ${groups.length - MAX_DUPLICATE_GROUPS} more groups`)
        if (empty.length) out.push(`\nEmpty files (${empty.length}):`, ...empty.map((f) => `   ${f}`))
        return out.join('\n')
      })
  )

  registerStrictTool(
    server,
    'compare',
    {
      description:
        'Compare two files or two folders. Files: a unified diff of their text (PDF and Office files are converted to text; binary files are compared by SHA-256). Folders: which files exist only in one of them and which differ (by size and SHA-256); then compare the differing files one by one.',
      inputSchema: {
        a: pathArg,
        b: pathArg,
        pattern: z.string().optional().describe('Folders only: compare just the files whose name matches, e.g. *.h'),
      },
      annotations: readOnly,
    },
    ({ a, b, pattern }) =>
      run(async () => {
        const fa = await sandbox.resolve(a, true)
        const fb = await sandbox.resolve(b, true)
        const [sa, sb] = await Promise.all([fs.stat(fa), fs.stat(fb)])
        if (sa.isDirectory() !== sb.isDirectory()) throw new Error('Compare two files or two folders, not one of each')
        if (sa.isDirectory()) {
          const nameRe = globToRegExp(pattern?.trim() || '*')
          return describeFolderDiff(fa, fb, await compareFolders(fa, fb, (name) => nameRe.test(name)))
        }
        if (sa.size === sb.size && (await sha256File(fa)) === (await sha256File(fb))) {
          return `The files are identical (${formatSize(sa.size)}).`
        }
        const [ta, tb] = await Promise.all([textForCompare(fa, sa.size), textForCompare(fb, sb.size)])
        if (ta === null || tb === null) {
          return `The files differ: ${formatSize(sa.size)} vs ${formatSize(sb.size)}; ${ta === null ? fa : fb} is not text, so there is no line diff.`
        }
        if (ta === tb) return 'The files differ in bytes (encoding or line endings), but their text is the same.'
        const patch = createTwoFilesPatch(fa, fb, ta, tb, '', '', { context: 3 })
        const body = patch.split('\n').slice(2)
        const added = body.filter((l) => l.startsWith('+') && !l.startsWith('+++')).length
        const removed = body.filter((l) => l.startsWith('-') && !l.startsWith('---')).length
        return `${added} lines added, ${removed} removed\n\n${body.join('\n')}`
      })
  )

  registerStrictTool(
    server,
    'run_script',
    {
      description: [
        'Run JavaScript to process files in the shared folders: parse CSV, JSON, logs or text, count, filter, aggregate, convert.',
        'Engine: QuickJS (modern JavaScript; no Node APIs, require/import, network or timers).',
        'Available functions: readFile(path) → string (text files); listDir(path) → [{ name, type: "file"|"dir"|"other", size }]',
        opts.allowWrite ? '; writeFile(path, text) creates or replaces a text file (missing folders are created)' : '',
        '; console.log(...). Paths are absolute or relative to a shared folder.',
        `The value of the last expression (or of a top-level return) is the result (keep it JSON-serializable and small). Limits: ${SCRIPT_TIMEOUT_MS / 1000} s, 64 MB memory.`,
        'For PDF or Office files use read_file instead.',
      ].join(''),
      inputSchema: { code: z.string().describe('JavaScript source; its last expression is the result') },
      // without write access a script can only read the shared folders, like the read tools
      annotations: { readOnlyHint: !opts.allowWrite, destructiveHint: opts.allowWrite, openWorldHint: false },
    },
    ({ code }) =>
      run(async () => {
        if (!opts.allowWrite || !opts.undo) return runScript(code, { paths: sandbox, allowWrite: opts.allowWrite })
        // what each file held when the script first wrote it, so that every change can be reverted
        const before = new Map<string, Buffer | null>()
        const beforeWrite = (file: string) => {
          if (before.has(file)) return
          try {
            before.set(file, readFileSync(file))
          } catch {
            before.set(file, null)
          }
        }
        let text: string
        let failed = false
        try {
          text = await runScript(code, { paths: sandbox, allowWrite: true, beforeWrite })
        } catch (e) {
          // a script that stopped half way has still written what it wrote
          text = e instanceof Error ? e.message : String(e)
          failed = true
        }
        const changes: FilesUndoInfo[] = []
        for (const [file, was] of before) {
          const id = await opts.undo.record(file, was)
          if (id) changes.push({ id, file })
        }
        return withUndo(text, changes, failed)
      })
  )

  if (!opts.allowWrite) return server

  const write = { readOnlyHint: false, destructiveHint: true, openWorldHint: false }

  registerStrictTool(
    server,
    'write_file',
    {
      description:
        'Create a text file, or replace the whole content of an existing one. Missing parent folders are created. For changes to part of a file use edit_file.',
      inputSchema: { path: pathArg, content: z.string().describe('The complete new content') },
      annotations: write,
    },
    ({ path: p, content }) =>
      run(async () => {
        const file = await sandbox.resolve(p, false)
        const existed = await fs
          .stat(file)
          .then((s) => {
            if (s.isDirectory()) throw new Error(`${p} is a folder`)
            return true
          })
          .catch((e) => {
            if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false
            throw e
          })
        const text = `${existed ? 'Replaced' : 'Created'} ${file} (${content.length} characters)`
        if (!opts.undo) {
          await fs.mkdir(path.dirname(file), { recursive: true })
          await fs.writeFile(file, content, 'utf8')
          return text
        }
        const id = await opts.undo.write(file, content)
        return withUndo(text, id ? { id, file } : null)
      })
  )

  registerStrictTool(
    server,
    'edit_file',
    {
      description:
        'Change part of a text file: each old_text must occur exactly once and is replaced by new_text. Edits apply in order. Read the file first and copy old_text exactly, with enough context to be unique.',
      inputSchema: {
        path: pathArg,
        edits: z
          .array(z.object({ old_text: z.string().min(1), new_text: z.string() }))
          .min(1)
          .describe('Replacements, applied in order'),
      },
      annotations: write,
    },
    ({ path: p, edits }) =>
      run(async () => {
        const file = await sandbox.resolve(p, true)
        if (await looksBinary(file)) throw new Error(`${p} is a binary file`)
        const text = applyEdits(await fs.readFile(file, 'utf8'), edits)
        const message = `Applied ${edits.length} edit${edits.length === 1 ? '' : 's'} to ${file}`
        if (!opts.undo) {
          await fs.writeFile(file, text, 'utf8')
          return message
        }
        const id = await opts.undo.write(file, text)
        return withUndo(message, id ? { id, file } : null)
      })
  )

  registerStrictTool(
    server,
    'create_directory',
    {
      description: 'Create a folder (and missing parents).',
      inputSchema: { path: pathArg },
      annotations: { ...write, destructiveHint: false, idempotentHint: true },
    },
    ({ path: p }) =>
      run(async () => {
        const dir = await sandbox.resolve(p, false)
        await fs.mkdir(dir, { recursive: true })
        return `Created ${dir}`
      })
  )

  registerStrictTool(
    server,
    'delete_file',
    {
      description:
        'Delete one file. The whole file is kept, so the user can put it back with Revert for 30 days. Not for folders (move or ask the user) and not for a shared folder itself.',
      inputSchema: { path: pathArg },
      annotations: write,
    },
    ({ path: p }) =>
      run(async () => {
        const file = await sandbox.resolve(p, true)
        if (sandbox.roots.includes(file)) throw new Error(`${p} is a shared folder itself; it can't be deleted`)
        const info = await fs.stat(file) // the path is already resolved: a link points at its real file
        if (info.isDirectory()) throw new Error(`${p} is a folder; delete_file deletes files only`)
        if (!info.isFile()) throw new Error(`${p} is not a regular file`)
        if (!opts.undo) throw new Error('Deleting is not available: there is no place to keep a copy for undo.')
        return withUndo(`Deleted ${file}`, { id: await opts.undo.remove(file), file })
      })
  )

  registerStrictTool(
    server,
    'move_file',
    {
      description: 'Move or rename a file or folder. The destination must not exist.',
      inputSchema: { source: pathArg, destination: pathArg },
      annotations: write,
    },
    ({ source, destination }) =>
      run(async () => {
        const from = await sandbox.resolve(source, true)
        if (sandbox.roots.includes(from)) throw new Error(`${source} is a shared folder itself; it can't be moved`)
        const to = await sandbox.resolve(destination, false)
        const taken = await fs
          .access(to)
          .then(() => true)
          .catch(() => false)
        if (taken) throw new Error(`${destination} already exists`)
        const message = `Moved ${from} → ${to}`
        if (opts.undo) return withUndo(message, { id: await opts.undo.move(from, to), file: to })
        await fs.mkdir(path.dirname(to), { recursive: true })
        await fs.rename(from, to)
        return message
      })
  )

  return server
}

/** A ZIP archive's listing, or the text of one file inside it */
async function readZip(file: string, entry: string | undefined): Promise<string> {
  const entries = await listZip(file)
  if (!entry) {
    const files = entries.filter((e) => !e.name.endsWith('/'))
    const total = files.reduce((sum, e) => sum + e.size, 0)
    const shown = files.slice(0, MAX_ZIP_LISTED).map((e) => `${e.name} (${formatSize(e.size)})`)
    if (files.length > shown.length) shown.push(`… and ${files.length - shown.length} more`)
    return `${file}: ZIP archive, ${files.length} files, ${formatSize(total)} unpacked. Read one with entry.\n${shown.join('\n')}`
  }
  const wanted = entry.replace(/^\/+/, '')
  const found = entries.find((e) => e.name === wanted)
  if (!found) throw new Error(`No ${wanted} in ${file}; call read_file without entry to list the archive`)
  if (found.name.endsWith('/')) throw new Error(`${wanted} is a folder inside the archive`)
  const data = await readZipEntry(file, found)
  if (data.subarray(0, 8192).includes(0)) {
    return `${wanted} in ${file} is a binary file (${detectKind(data.subarray(0, 8192))}, ${formatSize(data.length)}); it can't be read as text.`
  }
  return new TextDecoder('utf-8').decode(data)
}

/** The text of a file for compare, or null when it is binary or too large */
async function textForCompare(file: string, size: number): Promise<string | null> {
  if (isDocument(file)) return parseFile(file)
  if (size > MAX_TEXT_FILE_BYTES || (await looksBinary(file))) return null
  return fs.readFile(file, 'utf8')
}

function describeFolderDiff(a: string, b: string, d: Awaited<ReturnType<typeof compareFolders>>): string {
  const list = (title: string, items: string[]) => {
    if (!items.length) return []
    const shown = items.slice(0, MAX_COMPARE_LISTED)
    if (items.length > shown.length) shown.push(`… and ${items.length - shown.length} more`)
    return [`\n${title} (${items.length}):`, ...shown.map((x) => `   ${x}`)]
  }
  const out = [
    `A: ${a}\nB: ${b}`,
    `${d.same} identical, ${d.changed.length} differ, ${d.onlyA.length} only in A, ${d.onlyB.length} only in B${d.truncated ? ' (stopped early: too many files)' : ''}`,
    ...list('Only in A', d.onlyA),
    ...list('Only in B', d.onlyB),
    ...list(
      'Differ',
      d.changed.map(
        (c) =>
          `${c.rel} (${c.sizeA === c.sizeB ? formatSize(c.sizeA) : `${formatSize(c.sizeA)} → ${formatSize(c.sizeB)}`})`
      )
    ),
  ]
  return out.join('\n')
}

/** Applies edit_file's replacements; each old_text must occur exactly once */
export function applyEdits(text: string, edits: { old_text: string; new_text: string }[]): string {
  let result = text
  edits.forEach((edit, i) => {
    const first = result.indexOf(edit.old_text)
    if (first === -1) throw new Error(`Edit ${i + 1}: old_text not found. Nothing was changed.`)
    if (result.indexOf(edit.old_text, first + 1) !== -1) {
      throw new Error(`Edit ${i + 1}: old_text occurs more than once; add context. Nothing was changed.`)
    }
    result = result.slice(0, first) + edit.new_text + result.slice(first + edit.old_text.length)
  })
  return result
}

/** [line index, match position] of the first matches, and how many lines matched in all */
type LineMatches = { hits: [number, number][]; total: number }
type LineMatcher = (text: string) => LineMatches

const regexSearch = new vm.Script(`(() => {
  const hits = []
  let total = 0
  const lines = text.split('\\n')
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i])
    if (m) {
      total++
      if (hits.length < max) hits.push([i, m.index])
    }
  }
  return { hits, total }
})()`)

export function lineMatcher(contains: string, regex: boolean): LineMatcher {
  if (!regex) {
    const needle = contains.toLowerCase()
    return (text) => {
      const hits: [number, number][] = []
      let total = 0
      text.split('\n').forEach((line, i) => {
        const index = line.toLowerCase().indexOf(needle)
        if (index === -1) return
        total++
        if (hits.length < MAX_MATCHES_PER_FILE) hits.push([i, index])
      })
      return { hits, total }
    }
  }
  let re: RegExp
  try {
    re = new RegExp(contains, 'i')
  } catch (e) {
    throw new Error(`Invalid regular expression: ${e instanceof Error ? e.message : String(e)}`)
  }
  const context = vm.createContext({ re, max: MAX_MATCHES_PER_FILE, text: '' })
  return (text) => {
    context.text = text
    try {
      const { hits, total } = regexSearch.runInContext(context, { timeout: REGEX_TIMEOUT_MS }) as LineMatches
      return { hits: hits.map(([line, index]) => [line, index]), total }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
        throw new Error('The regular expression is too slow (catastrophic backtracking); simplify it.')
      }
      throw e
    } finally {
      context.text = ''
    }
  }
}

/** A long line as the part around the match */
function clipLine(line: string, index: number): string {
  const trimmed = line.trim()
  if (trimmed.length <= 200) return trimmed
  const start = Math.max(0, index - 80)
  return `${start > 0 ? '…' : ''}${line.slice(start, start + 200).trim()}…`
}

/** The matching lines of a small text file ("\n    12: …" each), or null when nothing matches */
async function findInFile(file: string, matcher: LineMatcher): Promise<{ text: string; total: number } | null> {
  let text: string
  try {
    const stat = await fs.stat(file)
    if (stat.size > MAX_CONTENT_SEARCH_BYTES || (await looksBinary(file))) return null
    text = await fs.readFile(file, 'utf8')
  } catch {
    return null
  }
  const { hits, total } = matcher(text)
  if (total === 0) return null
  const lines = text.split('\n')
  let out = hits.map(([i, index]) => `\n    ${i + 1}: ${clipLine(lines[i], index)}`).join('')
  if (total > hits.length)
    out += `\n    … ${total - hits.length} more matching line${total - hits.length === 1 ? '' : 's'}`
  return { text: out, total }
}

/**
 * What write_file or edit_file would make of a file, for the approval dialog's diff: the current
 * text (null for a new file) and the new one. Null for other tools.
 */
export async function previewChange(
  folders: string[],
  toolName: string,
  args: unknown
): Promise<FilesChangePreview | null> {
  if (!FILES_DIFF_TOOLS.has(toolName)) return null
  const a = (args ?? {}) as { path?: unknown; content?: unknown; edits?: unknown }
  if (typeof a.path !== 'string') return null
  let file: string | undefined
  try {
    const sandbox = await FolderSandbox.create(folders)
    file = await sandbox.resolve(a.path, toolName === 'edit_file')
    let before: string | null = null
    const stat = await fs.stat(file).catch(() => null)
    if (stat?.isDirectory()) throw new Error(`${a.path} is a folder`)
    if (stat) {
      if (stat.size > MAX_TEXT_FILE_BYTES || (await looksBinary(file))) {
        throw new Error(`${file} is not a text file (${formatSize(stat.size)}); there is no preview`)
      }
      before = await fs.readFile(file, 'utf8')
    }
    if (toolName === 'write_file') {
      if (typeof a.content !== 'string') return null
      return { file, before, after: a.content }
    }
    if (!Array.isArray(a.edits)) return null
    return { file, before, after: applyEdits(before ?? '', a.edits as { old_text: string; new_text: string }[]) }
  } catch (e) {
    return { file, error: e instanceof Error ? e.message : String(e) }
  }
}
