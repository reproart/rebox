import fs from 'node:fs/promises'
import path from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { DocsLibrary } from './docs-index'
import { registerStrictTool } from './tool-args'

/**
 * Built-in "Docs" MCP server (see src/shared/mcp-docs.ts): docs_search finds the best passages in
 * the notes and documentation of the shared folders, docs_read reads a file or one section of it,
 * docs_files lists what is indexed. Read-only; only indexed files can be read, never other paths.
 * The index follows the files: changes show up within a few seconds.
 */

const READ_CHARS = 20_000
const SNIPPET_CHARS = 1500

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean }
const result = (text: string, isError = false): ToolResult => ({ content: [{ type: 'text', text }], isError })

/** The part of a markdown file a heading names (any part of its text), or null. */
export function sectionOf(text: string, section: string): string | null {
  const want = section.trim().toLowerCase()
  const lines = text.split(/\r?\n/)
  let start = -1
  let level = 0
  let fence = false
  for (let n = 0; n < lines.length; n++) {
    if (/^\s*(```|~~~)/.test(lines[n])) fence = !fence
    const m = fence ? null : /^(#{1,6})\s+(.*)/.exec(lines[n])
    if (!m) continue
    if (start >= 0 && m[1].length <= level) return lines.slice(start, n).join('\n').trim()
    if (start < 0 && m[2].toLowerCase().includes(want)) {
      start = n
      level = m[1].length
    }
  }
  return start >= 0 ? lines.slice(start).join('\n').trim() : null
}

export function headingsOf(text: string): string[] {
  const out: string[] = []
  let fence = false
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    else if (!fence && /^#{1,3}\s/.test(line)) out.push(line.trim())
  }
  return out
}

export function createDocsServer(opts: { folders: string[]; recheckMs?: number }): McpServer {
  const roots = opts.folders.map((f) => path.resolve(f))
  const library = new DocsLibrary(roots, opts.recheckMs)
  const server = new McpServer({ name: 'rebox-docs', version: '1.0.0' })
  const readOnly = { readOnlyHint: true, openWorldHint: false }
  const guard = async (fn: () => Promise<ToolResult>): Promise<ToolResult> => {
    try {
      return await fn()
    } catch (e) {
      return result(e instanceof Error ? e.message : String(e), true)
    }
  }

  registerStrictTool(
    server,
    'docs_search',
    {
      title: 'Search the notes and documentation',
      description:
        "Search the notes and documentation in the shared folders (markdown and text files) for passages matching the query. Keyword search: use the words the text would use, including exact names (a setting, a function, a project). Returns the best passages with their file and heading; read more with docs_read. Use it before answering from memory about the user's own projects, settings and decisions, and cite the file.",
      inputSchema: {
        query: z.string().describe('keywords or a question'),
        k: z.number().int().min(1).max(20).optional().describe('how many passages (default 5, at most 20)'),
        path: z.string().optional().describe('only files whose path contains this, e.g. projects/'),
      },
      annotations: readOnly,
    },
    ({ query, k, path: only }) =>
      guard(async () => {
        const q = query.trim()
        if (!q) return result('Empty query.', true)
        const index = await library.get()
        if (!index.passages.length) {
          return result('No notes or documentation found in the shared folders (markdown and text files are indexed).')
        }
        const hits = index.search(q, k ?? 5, only?.trim() || undefined)
        if (!hits.length)
          return result('No results. Try other words: exact names, or the words the documents would use.')
        return result(
          hits
            .map((h) => {
              const text = h.text.length <= SNIPPET_CHARS ? h.text : `${h.text.slice(0, SNIPPET_CHARS)} …`
              return `[${h.path}${h.title ? ` > ${h.title}` : ''}] (score ${h.score})\n${text}`
            })
            .join('\n\n---\n\n')
        )
      })
  )

  registerStrictTool(
    server,
    'docs_read',
    {
      title: 'Read a document',
      description:
        'Read a file found by docs_search or docs_files, or one section of it: a markdown heading (any part of its text). Paths as those tools show them.',
      inputSchema: {
        path: z.string().describe('the file, e.g. notes/projects/plan.md'),
        section: z.string().optional().describe('a heading, or part of one'),
      },
      annotations: readOnly,
    },
    ({ path: p, section }) =>
      guard(async () => {
        const index = await library.get()
        const want = p.trim().replace(/^\.?\//, '')
        const exact = [...index.files.keys()].filter((f) => f === want)
        const matches = exact.length ? exact : want ? [...index.files.keys()].filter((f) => f.endsWith(`/${want}`)) : []
        if (matches.length !== 1) {
          const near = want ? [...index.files.keys()].filter((f) => f.includes(path.basename(want))).slice(0, 10) : []
          return result(
            `${matches.length ? `${want} matches ${matches.length} files` : `No file ${want}`}${near.length ? `: ${near.join(', ')}` : ''}. Use docs_files for the paths.`,
            true
          )
        }
        const shown = matches[0]
        const file = index.files.get(shown) as string
        let text = await fs.readFile(file, 'utf8')
        if (section?.trim()) {
          const part = sectionOf(text, section)
          if (part === null) {
            const hs = headingsOf(text)
            return result(
              `No section ${JSON.stringify(section)} in ${shown}.${hs.length ? ` Headings: ${hs.slice(0, 60).join(' | ')}` : ''}`,
              true
            )
          }
          text = part
        }
        if (text.length > READ_CHARS) {
          const hs = headingsOf(text)
          text = `${text.slice(0, READ_CHARS)}\n\n[cut at ${READ_CHARS} characters${hs.length ? `; read a section: ${hs.slice(0, 60).join(' | ')}` : ''}]`
        }
        return result(`# ${shown}\n\n${text}`)
      })
  )

  registerStrictTool(
    server,
    'docs_files',
    {
      title: 'List the documents',
      description: 'List the indexed notes and documentation files (optionally those whose path contains a string).',
      inputSchema: { path: z.string().optional().describe('only paths containing this') },
      annotations: readOnly,
    },
    ({ path: only }) =>
      guard(async () => {
        const index = await library.get()
        const counts = new Map<string, number>()
        for (const p of index.passages) counts.set(p.path, (counts.get(p.path) ?? 0) + 1)
        const sub = (only ?? '').toLowerCase()
        const rows = [...counts]
          .filter(([p]) => p.toLowerCase().includes(sub))
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([p, n]) => `${p}  (${n} passages)`)
        return result(rows.join('\n') || 'No files.')
      })
  )

  return server
}
