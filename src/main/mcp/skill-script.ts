import { runScript } from './script-runner'

/** The sandbox of run_script with no file access at all */
const noFiles = {
  resolveSync(): string {
    throw new Error('This script has no file access')
  },
}

export const SKILL_SCRIPT_TIMEOUT_MS = 5000
const SKILL_SCRIPT_MAX_CODE = 25_000
const SKILL_SCRIPT_MAX_INPUT = 500_000

/** The script of a copilot's skill (see shared/skills.ts): the same sandbox, the arguments as `input`, no files */
export async function runSkillScript(code: unknown, input: unknown): Promise<{ result?: string; error?: string }> {
  if (typeof code !== 'string' || code.length > SKILL_SCRIPT_MAX_CODE) return { error: 'Invalid script' }
  if (typeof input !== 'string' || input.length > SKILL_SCRIPT_MAX_INPUT) return { error: 'Invalid input' }
  try {
    JSON.parse(input)
  } catch {
    return { error: 'The input is not JSON' }
  }
  try {
    return {
      result: await runScript(code, { paths: noFiles, allowWrite: false, timeoutMs: SKILL_SCRIPT_TIMEOUT_MS, input }),
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}
