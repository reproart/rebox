import { shouldInterruptAfterDeadline } from 'quickjs-emscripten-core'
import { STATE_MAX_CHARS, type TopicValue } from '../../shared/reactions'
import { loadQuickJS } from '../mcp/script-runner'

/**
 * The pre and post scripts of a reaction (see shared/reactions.ts): JavaScript in QuickJS compiled to WebAssembly,
 * the same engine as the Files server's run_script, with less: no files at all, no network, no processes. The script
 * sees `event`, `topics` (the other topics it reads), `state` and (post) `answer` as plain data, and console.log; it gives back the value of its last
 * expression (or what it returns) and the state as it left it. Time and memory are capped, so a script that loops is
 * stopped, not the app.
 */

export const REACTION_SCRIPT_TIMEOUT_MS = 2_000
const MEMORY_LIMIT = 32 * 1024 * 1024
const STACK_LIMIT = 512 * 1024
const MAX_LOG_CHARS = 4_000

export interface ScriptEvent {
  source: 'mqtt'
  topic: string
  payload: string
  json: unknown
  time: string
}

/** A topic the reaction reads, as the scripts see it */
export interface ScriptTopic {
  payload: string
  json: unknown
  time: string
  retained: boolean
}

export interface ScriptInput {
  event: ScriptEvent
  topics?: Record<string, ScriptTopic>
  state: Record<string, unknown>
  answer?: string
}

export type ScriptOutcome =
  | { ok: true; value: unknown; state: Record<string, unknown>; log: string }
  | { ok: false; error: string; log: string }

const PRELUDE = `
const __in = JSON.parse(__input());
globalThis.event = __in.event;
globalThis.topics = __in.topics && typeof __in.topics === 'object' ? __in.topics : {};
globalThis.state = __in.state && typeof __in.state === 'object' ? __in.state : {};
if ('answer' in __in) globalThis.answer = __in.answer;
const __fmt = (v) => typeof v === 'string' ? v : (() => { try { return JSON.stringify(v) } catch { return String(v) } })();
globalThis.console = { log: (...a) => __print(a.map(__fmt).join(' ')) };
console.error = console.warn = console.info = console.log;
`

const parse = (payload: string): unknown => {
  try {
    return JSON.parse(payload)
  } catch {
    return null // not JSON
  }
}

/** The event as the scripts see it: the payload parsed when it is JSON */
export function scriptEvent(event: { topic: string; payload: string; at: number }): ScriptEvent {
  return {
    source: 'mqtt',
    topic: event.topic,
    payload: event.payload,
    json: parse(event.payload),
    time: new Date(event.at).toISOString(),
  }
}

/** The topics a reaction reads, as the scripts see them */
export function scriptTopics(topics: Record<string, TopicValue>): Record<string, ScriptTopic> {
  return Object.fromEntries(
    Object.entries(topics).map(([name, v]) => [
      name,
      { payload: v.payload, json: parse(v.payload), time: new Date(v.at).toISOString(), retained: v.retained },
    ])
  )
}

export async function runReactionScript(
  code: string,
  input: ScriptInput,
  timeoutMs = REACTION_SCRIPT_TIMEOUT_MS
): Promise<ScriptOutcome> {
  const QuickJS = await loadQuickJS()
  const runtime = QuickJS.newRuntime()
  runtime.setMemoryLimit(MEMORY_LIMIT)
  runtime.setMaxStackSize(STACK_LIMIT)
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
    vm.unwrapResult(vm.evalCode(PRELUDE, 'prelude.js')).dispose()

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
