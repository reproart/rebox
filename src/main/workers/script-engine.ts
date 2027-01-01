import variant from '@jitl/quickjs-singlefile-cjs-release-sync'
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSWASMModule,
  shouldInterruptAfterDeadline,
} from 'quickjs-emscripten-core'
import { STATE_MAX_CHARS } from '../../shared/reactions'
import type { ScriptInput, ScriptOutcome } from '../reactions/sandbox'
import type { Call } from './thread'

/**
 * JavaScript of the model in QuickJS compiled to WebAssembly. It runs in a thread of its own (script.worker.ts), so
 * only mcp/script-runner.ts and reactions/sandbox.ts know of it. A script has no Node APIs, no network and no
 * processes. Files it can only ask the main process for, which checks each path. Time and memory are capped.
 */

const MEMORY_LIMIT = 64 * 1024 * 1024
const STACK_LIMIT = 1024 * 1024
const MAX_WRITE_CHARS = 10 * 1024 * 1024
const MAX_OUTPUT_CHARS = 50_000
const REACTION_MEMORY_LIMIT = 32 * 1024 * 1024
const REACTION_STACK_LIMIT = 512 * 1024
const MAX_LOG_CHARS = 4_000

export interface FileScript {
  kind: 'files'
  code: string
  allowWrite: boolean
  timeoutMs: number
  /** JSON text: the script reads it as the global `input` */
  input?: string
}

export interface ReactionScript {
  kind: 'reaction'
  code: string
  input: ScriptInput
  timeoutMs: number
}

let modulePromise: Promise<QuickJSWASMModule> | null = null
/** Compiled once for a thread */
const loadQuickJS = () => {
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

/** run_script, calculate and the scripts of skills: output, files written and the result as text */
export async function runFileScript(job: FileScript, call: Call): Promise<string> {
  const QuickJS = await loadQuickJS()
  const runtime = QuickJS.newRuntime()
  runtime.setMemoryLimit(MEMORY_LIMIT)
  runtime.setMaxStackSize(STACK_LIMIT)
  const { code, timeoutMs } = job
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

  if (job.input !== undefined) define('__input', () => job.input)

  define('__print', (line) => {
    if (output.length < MAX_OUTPUT_CHARS) output += `${line}\n`
    return undefined
  })
  define('__readFile', (p) => String(call('readFile', p)))
  define('__listDir', (p) => String(call('listDir', p)))
  if (job.allowWrite) {
    define('__writeFile', (p, text) => {
      if (text.length > MAX_WRITE_CHARS) throw new Error('Content is too large to write')
      written.push(String(call('writeFile', p, text)))
      return undefined
    })
  }

  try {
    const prelude = vm.evalCode(
      job.input !== undefined ? `${PRELUDE}\nglobalThis.input = JSON.parse(__input());` : PRELUDE,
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

const REACTION_PRELUDE = `
const __in = JSON.parse(__input());
globalThis.event = __in.event;
globalThis.topics = __in.topics && typeof __in.topics === 'object' ? __in.topics : {};
globalThis.state = __in.state && typeof __in.state === 'object' ? __in.state : {};
if ('answer' in __in) globalThis.answer = __in.answer;
const __fmt = (v) => typeof v === 'string' ? v : (() => { try { return JSON.stringify(v) } catch { return String(v) } })();
globalThis.console = { log: (...a) => __print(a.map(__fmt).join(' ')) };
console.error = console.warn = console.info = console.log;
`

/** The pre or post script of a reaction: the value and the state it left */
export async function runReaction(job: ReactionScript): Promise<ScriptOutcome> {
  const { code, input, timeoutMs } = job
  const QuickJS = await loadQuickJS()
  const runtime = QuickJS.newRuntime()
  runtime.setMemoryLimit(REACTION_MEMORY_LIMIT)
  runtime.setMaxStackSize(REACTION_STACK_LIMIT)
  const deadline = Date.now() + timeoutMs
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(deadline))
  const vm = runtime.newContext()
  let log = ''
  try {
    const define = (name: string, impl: (arg: string) => string | undefined) => {
      const fn = vm.newFunction(name, (h) => {
        const result = impl(h ? vm.getString(h) : '')
        return result === undefined ? vm.undefined : vm.newString(result)
      })
      vm.setProp(vm.global, name, fn)
      fn.dispose()
    }
    const json = JSON.stringify(input)
    define('__input', () => json)
    define('__print', (line) => {
      if (log.length < MAX_LOG_CHARS) log += `${line}\n`
      return undefined
    })
    vm.unwrapResult(vm.evalCode(REACTION_PRELUDE, 'prelude.js')).dispose()

    let result = vm.evalCode(code, 'script.js')
    if (result.error) {
      // `return x` at the top level is a syntax error: nothing ran, so run it again as a function body
      const err = vm.dump(result.error) as { name?: string; message?: string } | undefined
      if (err?.name === 'SyntaxError' && /return/i.test(String(err.message))) {
        result.error.dispose()
        result = vm.evalCode(`(function () {\n${code}\n})()`, 'script.js')
      }
    }
    if (result.error) {
      const e = vm.dump(result.error) as { name?: string; message?: string; stack?: string } | string
      result.error.dispose()
      let error: string
      if (typeof e !== 'object' || !e) error = String(e)
      else if (e.name === 'InternalError' && /interrupted/i.test(e.message ?? '') && Date.now() >= deadline - 50) {
        error = `the script ran longer than ${timeoutMs / 1000} s and was stopped`
      } else if (/out of memory/i.test(e.message ?? '')) error = 'the script ran out of memory'
      else {
        const where = e.stack
          ?.split('\n')
          .find((l) => l.includes('script.js'))
          ?.trim()
        error = `${e.name ?? 'Error'}: ${e.message ?? ''}${where ? ` (${where})` : ''}`
      }
      return { ok: false, error, log: log.trimEnd() }
    }
    const value = vm.dump(result.value)
    result.value.dispose()
    const stateHandle = vm.getProp(vm.global, 'state')
    const state = vm.dump(stateHandle)
    stateHandle.dispose()
    const kept = state && typeof state === 'object' && !Array.isArray(state) ? (state as Record<string, unknown>) : {}
    if (JSON.stringify(kept).length > STATE_MAX_CHARS) {
      return { ok: false, error: `state is larger than ${STATE_MAX_CHARS} characters as JSON`, log: log.trimEnd() }
    }
    return { ok: true, value, state: kept, log: log.trimEnd() }
  } finally {
    vm.dispose()
    runtime.dispose()
  }
}
