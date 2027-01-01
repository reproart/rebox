import type { TopicValue } from '../../shared/reactions'
import { JobTimeout } from '../workers/pool'
import type { ReactionScript } from '../workers/script-engine'
import { SCRIPT_GRACE_MS, scriptPool } from '../workers/scripts'

/**
 * The pre and post scripts of a reaction (see shared/reactions.ts): JavaScript in QuickJS compiled to WebAssembly,
 * the same engine as the Files server's run_script, with less: no files at all, no network, no processes. The script
 * sees `event`, `topics` (the other topics it reads), `state` and (post) `answer` as plain data, and console.log; it gives back the value of its last
 * expression (or what it returns) and the state as it left it. Time and memory are capped, so a script that loops is
 * stopped, not the app.
 */

export const REACTION_SCRIPT_TIMEOUT_MS = 2_000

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
  const job: ReactionScript = { kind: 'reaction', code, input, timeoutMs }
  try {
    return await scriptPool.run<ScriptOutcome>(job, { timeoutMs: timeoutMs + SCRIPT_GRACE_MS })
  } catch (e) {
    const error = e instanceof JobTimeout ? `the script ran longer than ${timeoutMs / 1000} s and was stopped` : null
    return { ok: false, error: error ?? (e instanceof Error ? e.message : String(e)), log: '' }
  }
}
