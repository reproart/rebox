import { type Dirent, existsSync, realpathSync, type Stats } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { isEpubFilePath, isOfficeFilePath } from '../../shared/file-extensions'
import { parseFile } from '../file-parser'
import type { PdfOcrOptions } from '../pdf/ocr'
import { runScript, SCRIPT_TIMEOUT_MS } from './script-runner'

/**
 * Built-in "Files" MCP server (see src/shared/mcp-files.ts): reads, searches and, when allowed,
 * edits files in the folders the user picked in Settings → MCP. Every path is resolved through
 * realpath and must stay inside one of those folders, so `..` and symlinks can't lead out.
 * There is no delete tool. Read tools are annotated readOnlyHint (approved automatically by
 * default); write tools go through the usual tool approval dialog.
 */

/** Characters returned by one read_file call; the rest is paged with offset/limit */
export const MAX_READ_CHARS = 50_000
const MAX_LIST_ENTRIES = 1000
const MAX_SEARCH_RESULTS = 200
const MAX_SEARCH_VISITED = 20_000
const MAX_CONTENT_SEARCH_BYTES = 2 * 1024 * 1024
const MAX_TEXT_FILE_BYTES = 20 * 1024 * 1024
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
      throw new Error(`Access denied: ${input} is outside the shared folders (${this.roots.join(', ')})`)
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

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean }
const ok = (text: string): ToolResult => ({ content: [{ type: 'text', text }] })

async function run(fn: () => Promise<string>): Promise<ToolResult> {
  try {
    return ok(await fn())
  } catch (e) {
    return { isError: true, content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }] }
  }
}

export async function createFilesServer(opts: {
  folders: string[]
  allowWrite: boolean
  /** recognizes PDF pages without a text layer (the OCR model from Default Models) */
  pdfOcr?: PdfOcrOptions
}): Promise<McpServer> {
  const sandbox = await FolderSandbox.create(opts.folders)
  const server = new McpServer({ name: 'rebox-files', version: '1.0.0' })
  const readOnly = { readOnlyHint: true, openWorldHint: false }
  const pathArg = z.string().describe('Absolute path, ~/path, or a path relative to a shared folder')

  server.registerTool(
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
          : 'No folders are shared. Ask the user to add one in Settings → MCP → Files.'
      )
  )

  server.registerTool(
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

  server.registerTool(
    'read_file',
    {
      description:
        'Read a file as text. Text and code files of any encoding; PDF, Word, Excel, PowerPoint and EPUB are converted to text (scanned PDF pages are recognized when an OCR model is set). Long files come in pages: use offset (first line, 1-based) and limit (number of lines).',
      inputSchema: {
        path: pathArg,
        offset: z.number().int().min(1).optional().describe('First line to return, 1-based'),
        limit: z.number().int().min(1).optional().describe('How many lines to return'),
      },
      annotations: readOnly,
    },
    ({ path: p, offset, limit }) =>
      run(async () => {
        const file = await sandbox.resolve(p, true)
        const stat = await fs.stat(file)
        if (stat.isDirectory()) throw new Error(`${p} is a folder; use list_directory`)
        if (!isDocument(file)) {
          if (stat.size > MAX_TEXT_FILE_BYTES) throw new Error(`${p} is too large to read (${formatSize(stat.size)})`)
          if (await looksBinary(file))
            return `${file} is a binary file (${formatSize(stat.size)}); it can't be read as text.`
        }
        return pageText(await parseFile(file, { pdfOcr: opts.pdfOcr }), offset, limit)
      })
  )

  server.registerTool(
    'search_files',
    {
      description:
        'Find files under a folder by name (substring, or a glob like *.md), optionally only those containing some text. Skips hidden folders and node_modules.',
      inputSchema: {
        path: pathArg,
        pattern: z.string().describe('Part of the file name, or a glob such as *.md or report-??.pdf'),
        contains: z.string().optional().describe('Only files whose text contains this (case-insensitive)'),
      },
      annotations: readOnly,
    },
    ({ path: p, pattern, contains }) =>
      run(async () => {
        const root = await sandbox.resolve(p, true)
        const nameRe = globToRegExp(pattern)
        const needle = contains?.toLowerCase()
        const results: string[] = []
        let visited = 0
        const walk = async (dir: string): Promise<void> => {
          let entries: Dirent[]
          try {
            entries = await fs.readdir(dir, { withFileTypes: true })
          } catch {
            return
          }
          for (const e of entries) {
            if (results.length >= MAX_SEARCH_RESULTS || ++visited > MAX_SEARCH_VISITED) return
            const full = path.join(dir, e.name)
            if (e.isDirectory()) {
              if (!e.name.startsWith('.') && !SKIP_DIRS.has(e.name)) await walk(full)
              continue
            }
            if (!e.isFile() || !nameRe.test(e.name)) continue
            if (!needle) {
              results.push(full)
              continue
            }
            const hit = await findInFile(full, needle)
            if (hit) results.push(`${full}\n    ${hit}`)
          }
        }
        await walk(root)
        if (!results.length) return 'Nothing found.'
        const capped = results.length >= MAX_SEARCH_RESULTS || visited > MAX_SEARCH_VISITED
        return `${results.join('\n')}${capped ? '\n… (stopped early; narrow the folder or pattern)' : ''}`
      })
  )

  server.registerTool(
    'get_file_info',
    {
      description: 'Size, type and modification time of a file or folder.',
      inputSchema: { path: pathArg },
      annotations: readOnly,
    },
    ({ path: p }) =>
      run(async () => {
        const file = await sandbox.resolve(p, true)
        const s: Stats = await fs.stat(file)
        return [
          `path: ${file}`,
          `type: ${s.isDirectory() ? 'folder' : 'file'}`,
          `size: ${formatSize(s.size)} (${s.size} bytes)`,
          `modified: ${s.mtime.toISOString()}`,
          `created: ${s.birthtime.toISOString()}`,
        ].join('\n')
      })
  )

  server.registerTool(
    'run_script',
    {
      description: [
        'Run JavaScript to process files in the shared folders: parse CSV, JSON, logs or text, count, filter, aggregate, convert.',
        'Engine: QuickJS (modern JavaScript; no Node APIs, require/import, network or timers).',
        'Available functions: readFile(path) → string (text files); listDir(path) → [{ name, type: "file"|"dir"|"other", size }]',
        opts.allowWrite ? '; writeFile(path, text) creates or replaces a text file (missing folders are created)' : '',
        '; console.log(...). Paths are absolute or relative to a shared folder.',
        `The value of the last expression is returned (keep it JSON-serializable and small). Limits: ${SCRIPT_TIMEOUT_MS / 1000} s, 64 MB memory.`,
        'For PDF or Office files use read_file instead.',
      ].join(''),
      inputSchema: { code: z.string().describe('JavaScript source; its last expression is the result') },
      // without write access a script can only read the shared folders, like the read tools
      annotations: { readOnlyHint: !opts.allowWrite, destructiveHint: opts.allowWrite, openWorldHint: false },
    },
    ({ code }) => run(() => runScript(code, { paths: sandbox, allowWrite: opts.allowWrite }))
  )

  if (!opts.allowWrite) return server

  const write = { readOnlyHint: false, destructiveHint: true, openWorldHint: false }

  server.registerTool(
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
        await fs.mkdir(path.dirname(file), { recursive: true })
        await fs.writeFile(file, content, 'utf8')
        return `${existed ? 'Replaced' : 'Created'} ${file} (${content.length} characters)`
      })
  )

  server.registerTool(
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
        let text = await fs.readFile(file, 'utf8')
        edits.forEach((edit, i) => {
          const first = text.indexOf(edit.old_text)
          if (first === -1) throw new Error(`Edit ${i + 1}: old_text not found. Nothing was changed.`)
          if (text.indexOf(edit.old_text, first + 1) !== -1) {
            throw new Error(`Edit ${i + 1}: old_text occurs more than once; add context. Nothing was changed.`)
          }
          text = text.slice(0, first) + edit.new_text + text.slice(first + edit.old_text.length)
        })
        await fs.writeFile(file, text, 'utf8')
        return `Applied ${edits.length} edit${edits.length === 1 ? '' : 's'} to ${file}`
      })
  )

  server.registerTool(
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

  server.registerTool(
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
        await fs.mkdir(path.dirname(to), { recursive: true })
        await fs.rename(from, to)
        return `Moved ${from} → ${to}`
      })
  )

  return server
}

/** First matching line of a small text file, or null */
async function findInFile(file: string, needle: string): Promise<string | null> {
  try {
    const stat = await fs.stat(file)
    if (stat.size > MAX_CONTENT_SEARCH_BYTES || (await looksBinary(file))) return null
    const text = await fs.readFile(file, 'utf8')
    const lines = text.split('\n')
    const index = lines.findIndex((l) => l.toLowerCase().includes(needle))
    if (index === -1) return null
    const line = lines[index].trim()
    return `${index + 1}: ${line.length > 200 ? `${line.slice(0, 200)}…` : line}`
  } catch {
    return null
  }
}
