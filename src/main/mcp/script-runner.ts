import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { JobTimeout } from '../workers/pool'
import type { FileScript } from '../workers/script-engine'
import { SCRIPT_GRACE_MS, scriptPool } from '../workers/scripts'

/**
 * run_script for the Files MCP server: JavaScript in QuickJS compiled to WebAssembly, in a thread of its own
 * (workers/script-engine.ts). The script has no Node APIs, no network and no processes; it sees only
 * readFile / listDir / writeFile (writes only when changes are allowed) and console.log. The files are read and
 * written here, in the main process, each path checked by the Files server's sandbox. Time and memory are
 * capped, so a runaway script is stopped, not the app, and the window goes on meanwhile.
 */

export const SCRIPT_TIMEOUT_MS = 10_000
const MAX_READ_BYTES = 20 * 1024 * 1024

export interface ScriptPaths {
  resolveSync(input: string, mustExist: boolean): string
}

interface ScriptOptions {
  paths: ScriptPaths
  allowWrite: boolean
  timeoutMs?: number
  /** called with the file just before the script writes it (the first write of a file is the one that matters) */
  beforeWrite?: (file: string) => void
  /** JSON text: the script reads it as the global `input` (the arguments of a skill's script) */
  input?: string
}

export async function runScript(code: string, opts: ScriptOptions): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? SCRIPT_TIMEOUT_MS
  const written: string[] = []
  const files: Record<string, (p: string, text: string) => string> = {
    readFile: (p) => readText(opts.paths, p),
    listDir: (p) => JSON.stringify(list(opts.paths, p)),
    writeFile: (p, text) => {
      if (!opts.allowWrite) throw new Error('This script may not write files')
      const file = opts.paths.resolveSync(p, false)
      opts.beforeWrite?.(file)
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, text, 'utf8')
      written.push(file)
      return file
    },
  }
  const job: FileScript = { kind: 'files', code, allowWrite: opts.allowWrite, timeoutMs, input: opts.input }
  try {
    return await scriptPool.run<string>(job, {
      timeoutMs: timeoutMs + SCRIPT_GRACE_MS,
      onCall: (name, [p, text]) => {
        if (!Object.hasOwn(files, name)) throw new Error(`Unknown function: ${name}`)
        return files[name](String(p), String(text))
      },
    })
  } catch (e) {
    if (!(e instanceof JobTimeout)) throw e
    // what it wrote before it was stopped is there
    const wrote = written.length ? `Written:\n${written.join('\n')}\n\n` : ''
    throw new Error(`${wrote}Error: the script ran longer than ${timeoutMs / 1000} s and was stopped`)
  }
}

function readText(paths: ScriptPaths, p: string): string {
  const file = paths.resolveSync(p, true)
  const stat = statSync(file)
  if (stat.isDirectory()) throw new Error(`${p} is a folder; use listDir`)
  if (stat.size > MAX_READ_BYTES) throw new Error(`${p} is too large (${stat.size} bytes)`)
  const bytes = readFileSync(file)
  if (bytes.subarray(0, 8192).includes(0)) throw new Error(`${p} is a binary file`)
  return bytes.toString('utf8')
}

function list(paths: ScriptPaths, p: string) {
  const dir = paths.resolveSync(p, true)
  return readdirSync(dir, { withFileTypes: true }).map((e) => {
    const type = e.isDirectory() ? 'dir' : e.isFile() ? 'file' : 'other'
    let size = 0
    if (type === 'file') {
      try {
        size = statSync(path.join(dir, e.name)).size
      } catch {
        // vanished meanwhile
      }
    }
    return { name: e.name, type, size }
  })
}
