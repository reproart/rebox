import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ScriptRuntime } from '../shared/skills'
import { notFoundHint, runProcess } from './mcp/shell-server'

/**
 * System scripts of a copilot's skills (see shared/skills.ts): a program the copilot carries, started on the user's
 * computer. This is the dangerous tier: the program runs with the user's rights and can read and change any file the
 * user can and use the network, whatever folder it starts in. So:
 *  - it never runs without a decision made here, in the main process, in a native dialog the page cannot click: the
 *    user sees the whole text of the script, where it runs and with what arguments;
 *  - "always allow" is remembered for the exact text only (a SHA-256 of runtime and code) in a file only this process
 *    writes: an edited script, or one that came with an imported copilot, asks again;
 *  - it runs in a new empty folder, or in the first folder the user shared with the Files tools, and never in a
 *    folder the page names; the arguments are passed as separate program arguments (never joined into a command
 *    line) and as JSON on stdin; secrets-looking variables are taken out of its environment; it is stopped after
 *    two minutes, its output is cut, and what it changed in the shared folder is reported.
 * Undoing what a script did is not offered: nothing records the files before it touches them.
 */

export const SYSTEM_SCRIPT_TIMEOUT_S = 120
const MAX_CODE = 25_000
const MAX_STDIN = 500_000
const MAX_ARGV = 16
const MAX_ARG_CHARS = 100_000
const SNAPSHOT_LIMIT = 5000
const REPORT_LIMIT = 40

export interface SystemScriptRun {
  copilot?: string
  skill: string
  script: string
  runtime: ScriptRuntime
  code: string
  argv: string[]
  stdin: string
  workdir: 'temp' | 'folder'
}

/** What the user is asked, shown in the native dialog */
export interface SystemScriptAsk {
  copilot?: string
  skill: string
  script: string
  runtime: ScriptRuntime
  code: string
  args: string
  /** where it runs: the shared folder, or null for a new empty one */
  folder: string | null
  hash: string
}

export type Decision = 'deny' | 'once' | 'always'

/** The text of the script and its runtime, as one fingerprint: what "always allow" is remembered for */
export function scriptHash(runtime: string, code: string): string {
  return createHash('sha256').update(runtime).update('\0').update(code).digest('hex')
}

/** The scripts the user allowed to run without asking again, by fingerprint; only this process writes the file */
export class ScriptApprovals {
  private data: Record<string, { name: string; at: number }> | null = null
  constructor(private readonly file: string) {}

  private load() {
    if (this.data) return this.data
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as {
        scripts?: Record<string, { name: string; at: number }>
      }
      this.data = parsed && typeof parsed.scripts === 'object' && parsed.scripts ? parsed.scripts : {}
    } catch {
      // missing or damaged: nothing is allowed, the user is asked again
      this.data = {}
    }
    return this.data
  }

  private save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    fs.writeFileSync(this.file, JSON.stringify({ version: 1, scripts: this.data }, null, 2), { mode: 0o600 })
  }

  has(hash: string): boolean {
    return hash in this.load()
  }

  add(hash: string, name: string) {
    this.load()[hash] = { name: name.slice(0, 100), at: Date.now() }
    this.save()
  }

  remove(hash: string): boolean {
    const data = this.load()
    if (!(hash in data)) return false
    delete data[hash]
    this.save()
    return true
  }
}

/** The environment of a script: the user's, without what looks like a secret (keys, tokens, passwords) */
export function scriptEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const secret = /(^|_)(API_?KEY|ACCESS_?KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIALS?|PRIVATE_?KEY|AUTH)(_|$)/i
  const out: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(base)) {
    // the agent socket of ssh is how git over ssh works; it holds no secret itself
    if (value !== undefined && (!secret.test(key) || key === 'SSH_AUTH_SOCK')) out[key] = value
  }
  return out
}

interface Launch {
  program: string
  args: string[]
  env: NodeJS.ProcessEnv
}

const EXTENSIONS: Record<ScriptRuntime, string> = { node: '.js', python: '.py', shell: '.sh', powershell: '.ps1' }

/** How each runtime is started with the script file and the arguments (each argument stays one argument) */
export function launchFor(runtime: ScriptRuntime, file: string, argv: string[]): Launch {
  switch (runtime) {
    case 'node':
      // the app's own Node: nothing to install
      return { program: process.execPath, args: [file, ...argv], env: { ELECTRON_RUN_AS_NODE: '1' } }
    case 'python':
      return {
        program: process.platform === 'win32' ? 'python' : 'python3',
        args: [file, ...argv],
        env: { PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
      }
    case 'shell':
      return {
        program: fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh',
        args: [file, ...argv],
        env: {},
      }
    case 'powershell':
      return {
        program: 'powershell.exe',
        args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, ...argv],
        env: {},
      }
  }
}

type Snapshot = Map<string, { size: number; mtimeMs: number }>

/** Files of a folder with size and time, to see afterwards what a script changed; `complete` is false when the folder is too big to track */
export async function snapshotFolder(
  root: string,
  limit = SNAPSHOT_LIMIT
): Promise<{ files: Snapshot; complete: boolean }> {
  const files: Snapshot = new Map()
  let complete = true
  const walk = async (dir: string) => {
    let entries: fs.Dirent[]
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (files.size >= limit) {
        complete = false
        return
      }
      const full = path.join(dir, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        // dependencies and repositories are big and not what a script is about
        if (entry.name === 'node_modules' || entry.name === '.git') continue
        await walk(full)
      } else if (entry.isFile()) {
        const stat = await fsp.stat(full).catch(() => null)
        if (stat) files.set(path.relative(root, full), { size: stat.size, mtimeMs: stat.mtimeMs })
      }
    }
  }
  await walk(root)
  return { files, complete }
}

export function diffSnapshots(before: Snapshot, after: Snapshot) {
  const created: string[] = []
  const modified: string[] = []
  const deleted: string[] = []
  for (const [file, now] of after) {
    const was = before.get(file)
    if (!was) created.push(file)
    else if (was.size !== now.size || was.mtimeMs !== now.mtimeMs) modified.push(file)
  }
  for (const file of before.keys()) if (!after.has(file)) deleted.push(file)
  return { created: created.sort(), modified: modified.sort(), deleted: deleted.sort() }
}

function changesText(diff: ReturnType<typeof diffSnapshots>, complete: boolean): string {
  const part = (label: string, files: string[]) =>
    files.length === 0
      ? ''
      : `\n${label} (${files.length}): ${files.slice(0, REPORT_LIMIT).join(', ')}${files.length > REPORT_LIMIT ? ', …' : ''}`
  const lines = part('Created', diff.created) + part('Changed', diff.modified) + part('Deleted', diff.deleted)
  const note = complete ? '' : '\n(The folder is large: only part of it was checked for changes.)'
  return lines || note ? `\n\n[Files in the shared folder after the run:${lines || '\n(no changes)'}${note}]` : ''
}

export interface SystemScriptDeps {
  confirm: (ask: SystemScriptAsk) => Promise<Decision>
  approvals: ScriptApprovals
  /** the user's environment (login shell) */
  env: () => Promise<NodeJS.ProcessEnv>
  /** the first folder the user shared with the Files tools, or null */
  sharedFolder: () => string | null
  signal?: AbortSignal
  timeoutS?: number
}

export type SystemScriptResult = { result: string; error?: undefined } | { error: string; result?: undefined }

const DENIED =
  'The user did not allow this script to run. Do not try it again; continue without it, or tell the user what you needed it for.'

/** Runs a system script after the user's decision; see the notes at the top of this file */
export async function runSystemScript(run: SystemScriptRun, deps: SystemScriptDeps): Promise<SystemScriptResult> {
  if (
    typeof run?.code !== 'string' ||
    run.code.length === 0 ||
    run.code.length > MAX_CODE ||
    !['node', 'python', 'shell', 'powershell'].includes(run.runtime)
  ) {
    return { error: 'Invalid script' }
  }
  if (
    !Array.isArray(run.argv) ||
    run.argv.length > MAX_ARGV ||
    run.argv.some((a) => typeof a !== 'string' || a.length > MAX_ARG_CHARS)
  ) {
    return { error: 'Invalid arguments' }
  }
  if (typeof run.stdin !== 'string' || run.stdin.length > MAX_STDIN) return { error: 'Invalid input' }
  if (run.runtime === 'powershell' && process.platform !== 'win32')
    return { error: 'PowerShell scripts run on Windows only' }
  if (run.runtime === 'shell' && process.platform === 'win32')
    return { error: 'Shell scripts run on macOS and Linux only; use PowerShell on Windows' }

  const folder = run.workdir === 'folder' ? deps.sharedFolder() : null
  if (run.workdir === 'folder' && !folder) {
    return {
      error: 'This script works in a shared folder, and none is shared. Add one in Settings → Tools (MCP) → Files.',
    }
  }
  if (folder && !(await fsp.stat(folder).catch(() => null))?.isDirectory()) return { error: `Not a folder: ${folder}` }

  const hash = scriptHash(run.runtime, run.code)
  if (!deps.approvals.has(hash)) {
    const decision = await deps.confirm({
      copilot: run.copilot,
      skill: run.skill,
      script: run.script,
      runtime: run.runtime,
      code: run.code,
      args: run.stdin,
      folder,
      hash,
    })
    if (decision === 'deny') return { error: DENIED }
    if (decision === 'always') deps.approvals.add(hash, `${run.skill} / ${run.script}`)
  }

  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'rebox-skill-'))
  try {
    const file = path.join(tmp, `script${EXTENSIONS[run.runtime]}`)
    await fsp.writeFile(file, run.code, 'utf8')
    const launch = launchFor(run.runtime, file, run.argv)
    let cwd = folder
    if (!cwd) {
      cwd = path.join(tmp, 'work')
      await fsp.mkdir(cwd)
    }
    const before = folder ? await snapshotFolder(folder) : null
    const env = { ...scriptEnv(await deps.env()), ...launch.env }
    const timeoutS = deps.timeoutS ?? SYSTEM_SCRIPT_TIMEOUT_S
    const result = await runProcess(launch.program, launch.args, {
      cwd,
      env,
      timeoutS,
      signal: deps.signal,
      stdin: run.stdin,
    })
    const after = folder && before ? await snapshotFolder(folder) : null

    const status = result.aborted
      ? 'Stopped by the user.'
      : result.timedOut
        ? `Stopped after ${timeoutS} s (timeout).`
        : `Exit code: ${result.exitCode}`
    const out = result.output.trimEnd() || '(no output)'
    const cut = result.truncated ? '\n[Output cut at 200000 characters.]' : ''
    const changes =
      before && after ? changesText(diffSnapshots(before.files, after.files), before.complete && after.complete) : ''
    const hint = notFoundHint(result, { shell: launch.program, env })
    return { result: `${status}\n\n${out}${cut}${changes}${hint}` }
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => undefined)
  }
}
