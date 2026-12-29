import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import variant from '@jitl/quickjs-singlefile-cjs-release-sync'
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSWASMModule,
  shouldInterruptAfterDeadline,
} from 'quickjs-emscripten-core'

/**
 * run_script for the Files MCP server: JavaScript in QuickJS compiled to WebAssembly. The script
 * has no Node APIs, no network and no processes; it sees only readFile / listDir / writeFile
 * (writes only when changes are allowed), each path checked by the Files server's sandbox, and
 * console.log. Time and memory are capped, so a runaway script is stopped, not the app.
 */

export const SCRIPT_TIMEOUT_MS = 10_000
const MEMORY_LIMIT = 64 * 1024 * 1024
const STACK_LIMIT = 1024 * 1024
const MAX_READ_BYTES = 20 * 1024 * 1024
const MAX_WRITE_CHARS = 10 * 1024 * 1024
const MAX_OUTPUT_CHARS = 50_000

export interface ScriptPaths {
  resolveSync(input: string, mustExist: boolean): string
}

let modulePromise: Promise<QuickJSWASMModule> | null = null
/** The QuickJS module, compiled once for every sandbox of the app (also src/main/reactions/sandbox.ts) */
export const loadQuickJS = () => {
  modulePromise ??= newQuickJSWASMModuleFromVariant(variant)
  return modulePromise
}

// Script-facing API on top of the native functions (which exchange strings only)
const PRELUDE = `
globalThis.listDir = (p) => JSON.parse(__listDir(String(p)));
globalThis.readFile = (p) => __readFile(String(p));
if (typeof __writeFile === 'function') globalThis.writeFile = (p, text) => __writeFile(String(p), String(text));
const __fmt = (v) => typeof v === 'string' ? v : (() => { try { return JSON.stringify(v) } catch { return String(v) } })();
globalThis.console = { log: (...a) => __print(a.map(__fmt).join(' ')) };
console.error = console.warn = console.info = console.log;
`

function clip(text: string): string {
  return text.length > MAX_OUTPUT_CHARS
    ? `${text.slice(0, MAX_OUTPUT_CHARS)}\n… (${text.length - MAX_OUTPUT_CHARS} more characters)`
    : text
}

export async function runScript(
  code: string,
  opts: {
    paths: ScriptPaths
    allowWrite: boolean
    timeoutMs?: number
    /** called with the file just before the script writes it (the first write of a file is the one that matters) */
    beforeWrite?: (file: string) => void
    /** JSON text: the script reads it as the global `input` (the arguments of a skill's script) */
    input?: string
  }
): Promise<string> {
  const QuickJS = await loadQuickJS()
  const runtime = QuickJS.newRuntime()
  runtime.setMemoryLimit(MEMORY_LIMIT)
  runtime.setMaxStackSize(STACK_LIMIT)
  const timeoutMs = opts.timeoutMs ?? SCRIPT_TIMEOUT_MS
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + timeoutMs))
  const vm = runtime.newContext()
  let output = ''
  const written: string[] = []

  const define = (name: string, impl: (...args: string[]) => string | undefined) => {
    const fn = vm.newFunction(name, (...handles: QuickJSHandle[]) => {
      try {
        const result = impl(...handles.map((h) => vm.getString(h)))
        return result === undefined ? vm.undefined : vm.newString(result)
      } catch (e) {
        return { error: vm.newError(e instanceof Error ? e.message : String(e)) }
      }
    })
    vm.setProp(vm.global, name, fn)
    fn.dispose()
  }

  if (opts.input !== undefined) define('__input', () => opts.input)

  define('__print', (line) => {
    if (output.length < MAX_OUTPUT_CHARS) output += `${line}\n`
    return undefined
  })
  define('__readFile', (p) => {
    const file = opts.paths.resolveSync(p, true)
    const stat = statSync(file)
    if (stat.isDirectory()) throw new Error(`${p} is a folder; use listDir`)
    if (stat.size > MAX_READ_BYTES) throw new Error(`${p} is too large (${stat.size} bytes)`)
    const bytes = readFileSync(file)
    if (bytes.subarray(0, 8192).includes(0)) throw new Error(`${p} is a binary file`)
    return bytes.toString('utf8')
  })
  define('__listDir', (p) => {
    const dir = opts.paths.resolveSync(p, true)
    const entries = readdirSync(dir, { withFileTypes: true }).map((e) => {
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
    return JSON.stringify(entries)
  })
  if (opts.allowWrite) {
    define('__writeFile', (p, text) => {
      if (text.length > MAX_WRITE_CHARS) throw new Error('Content is too large to write')
      const file = opts.paths.resolveSync(p, false)
      opts.beforeWrite?.(file)
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, text, 'utf8')
      written.push(file)
      return undefined
    })
  }

  try {
    const prelude = vm.evalCode(
      opts.input !== undefined ? `${PRELUDE}\nglobalThis.input = JSON.parse(__input());` : PRELUDE,
      'prelude.js'
    )
    vm.unwrapResult(prelude).dispose()

    const started = Date.now()
    let result = vm.evalCode(code, 'script.js')
    if (result.error) {
      // Models often write `return x` at the top level. A syntax error means nothing ran yet, so
      // the code is run again as a function body, and what it returns is the result.
      const err = vm.dump(result.error) as { name?: string; message?: string } | undefined
      if (err?.name === 'SyntaxError' && /return/i.test(String(err.message))) {
        result.error.dispose()
        result = vm.evalCode(`(function () {\n${code}\n})()`, 'script.js')
      }
    }
    const parts: string[] = []
    if (output) parts.push(`Output:\n${clip(output.trimEnd())}`)
    if (written.length) parts.push(`Written:\n${written.join('\n')}`)
    if (result.error) {
      const err = describeError(vm, result.error, timeoutMs, Date.now() - started)
      result.error.dispose()
      parts.push(`Error: ${err}`)
      throw new Error(parts.join('\n\n'))
    }
    const value = vm.dump(result.value)
    result.value.dispose()
    if (value !== undefined) {
      let text: string
      try {
        text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
      } catch {
        text = String(value)
      }
      parts.push(`Result:\n${clip(text)}`)
    }
    return parts.join('\n\n') || 'Done (no output; console.log values or end with an expression to return it).'
  } finally {
    vm.dispose()
    runtime.dispose()
  }
}

function describeError(vm: QuickJSContext, handle: QuickJSHandle, timeoutMs: number, elapsed: number): string {
  const e = vm.dump(handle) as { name?: string; message?: string; stack?: string } | string
  if (typeof e !== 'object' || !e) return String(e)
  if (e.name === 'InternalError' && /interrupted/i.test(e.message ?? '') && elapsed >= timeoutMs - 50) {
    return `the script ran longer than ${timeoutMs / 1000} s and was stopped`
  }
  if (/out of memory/i.test(e.message ?? '')) return 'the script ran out of memory (64 MB)'
  const where = e.stack
    ?.split('\n')
    .find((l) => l.includes('script.js'))
    ?.trim()
  return `${e.name ?? 'Error'}: ${e.message ?? ''}${where ? ` (${where})` : ''}`
}
