import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { registerStrictTool } from './tool-args'

/**
 * Built-in "Shell" MCP server (see src/shared/mcp-shell.ts): run_command runs a shell command,
 * run_python runs Python code. Each run asks `confirm` first (a native dialog in the app); a "no"
 * returns an error result and nothing runs. Output is stdout and stderr together, cut to
 * MAX_OUTPUT_CHARS (larger results are cut further and readable with read_tool_result).
 */

export const DEFAULT_TIMEOUT_S = 60
export const MAX_TIMEOUT_S = 600
const MAX_OUTPUT_CHARS = 200_000

export type ShellRun = { kind: 'command' | 'python'; text: string; cwd: string }

export interface ShellServerOptions {
  /** asks the user; true runs it */
  confirm: (run: ShellRun) => Promise<boolean>
  /** environment for the commands (the user's login shell environment) */
  env: () => Promise<NodeJS.ProcessEnv>
  /** folder commands run in when none is given */
  defaultCwd: () => string
  python?: string
  shell?: { file: string; args: (command: string) => string[] }
}

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean }
const text = (t: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: t }], isError })

function defaultShell() {
  if (process.platform === 'win32') {
    return { file: process.env.ComSpec || 'cmd.exe', args: (c: string) => ['/d', '/s', '/c', c] }
  }
  const file = process.env.SHELL && path.isAbsolute(process.env.SHELL) ? process.env.SHELL : '/bin/bash'
  return { file, args: (c: string) => ['-c', c] }
}

/** Runs a program, collecting output up to the limit; kills the whole process group on timeout or abort */
export function runProcess(
  file: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutS: number; signal?: AbortSignal; stdin?: string }
): Promise<{ output: string; exitCode: number | null; timedOut: boolean; aborted: boolean; truncated: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(file, args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: [opts.stdin !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    })
    // the program may not read its input at all: a closed pipe is not an error of ours
    child.stdin?.on('error', () => {})
    if (opts.stdin !== undefined) child.stdin?.end(opts.stdin)
    let output = ''
    let truncated = false
    let timedOut = false
    let aborted = false
    const add = (chunk: Buffer) => {
      if (output.length >= MAX_OUTPUT_CHARS) {
        truncated = true
        return
      }
      output += chunk.toString('utf8')
      if (output.length > MAX_OUTPUT_CHARS) {
        output = output.slice(0, MAX_OUTPUT_CHARS)
        truncated = true
      }
    }
    child.stdout?.on('data', add)
    child.stderr?.on('data', add)
    const kill = () => {
      try {
        if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch {
        // already gone
      }
    }
    const timer = setTimeout(() => {
      timedOut = true
      kill()
    }, opts.timeoutS * 1000)
    const onAbort = () => {
      aborted = true
      kill()
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    const finish = (exitCode: number | null, error?: Error) => {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      if (error) output += `${output ? '\n' : ''}${error.message}`
      resolve({ output, exitCode, timedOut, aborted, truncated })
    }
    child.on('error', (e) => finish(null, e))
    child.on('close', (code) => finish(code))
  })
}

/**
 * When a program was not found (exit 127, or the shell had nothing to start), says which shell ran and with
 * what PATH, so that the model and the user can see why: a tool set up only in an interactive terminal's
 * profile (nvm, fnm, volta, pyenv) is not in the environment Rebox reads.
 */
export function notFoundHint(
  result: { exitCode: number | null; output: string },
  where: { shell: string; env: NodeJS.ProcessEnv }
): string {
  const notFound =
    result.exitCode === 127 || result.exitCode === 9009 || (result.exitCode === null && /ENOENT/.test(result.output))
  if (!notFound) return ''
  const pathKey = Object.keys(where.env).find((k) => k.toUpperCase() === 'PATH')
  const searched = (pathKey && where.env[pathKey]) || '(empty)'
  const shown = searched.length > 800 ? `${searched.slice(0, 800)}…` : searched
  return `\n\n[A program was not found. Shell: ${where.shell}. PATH it ran with: ${shown}\nThis is the user's login-shell environment, read when Rebox started. A tool set up only in an interactive terminal's profile (nvm, fnm, volta, pyenv…) may be missing from it: call the program by its full path, or tell the user.]`
}

function describe(
  result: Awaited<ReturnType<typeof runProcess>>,
  timeoutS: number,
  where?: { shell: string; env: NodeJS.ProcessEnv }
): ToolResult {
  const status = result.aborted
    ? 'Stopped by the user.'
    : result.timedOut
      ? `Stopped after ${timeoutS} s (timeout). Pass a larger timeout_seconds if it needs longer.`
      : `Exit code: ${result.exitCode}`
  const out = result.output.trimEnd() || '(no output)'
  const cut = result.truncated ? `\n[Output cut at ${MAX_OUTPUT_CHARS} characters.]` : ''
  return text(`${status}\n\n${out}${cut}${where ? notFoundHint(result, where) : ''}`, result.exitCode !== 0)
}

export function createShellServer(opts: ShellServerOptions): McpServer {
  const server = new McpServer({ name: 'rebox-shell', version: '1.0.0' })
  const shell = opts.shell ?? defaultShell()
  const python = opts.python ?? (process.platform === 'win32' ? 'python' : 'python3')
  const timeoutArg = z
    .number()
    .int()
    .min(1)
    .max(MAX_TIMEOUT_S)
    .optional()
    .describe(`Seconds before the run is stopped (default ${DEFAULT_TIMEOUT_S}, at most ${MAX_TIMEOUT_S})`)
  const cwdArg = z.string().optional().describe('Folder to run in (default: the first shared Files folder, or home)')
  const annotations = { readOnlyHint: false, destructiveHint: true, openWorldHint: true }

  const resolveCwd = async (cwd?: string) => {
    const dir = cwd?.trim() ? path.resolve(cwd.trim().replace(/^~(?=$|\/)/, os.homedir())) : opts.defaultCwd()
    const stat = await fs.stat(dir).catch(() => null)
    if (!stat?.isDirectory()) throw new Error(`Not a folder: ${dir}`)
    return dir
  }

  registerStrictTool(
    server,
    'run_command',
    {
      description: `Run a shell command on the user's computer (${path.basename(shell.file)}) and get its output and exit code. The user confirms every run. Use it for what the other tools can't do: git, tests, package tools, unzip, file, checksums, converters. Prefer one command that does the whole job; keep output short (pipe to head, grep).`,
      inputSchema: {
        command: z.string().min(1).describe('The command line'),
        cwd: cwdArg,
        timeout_seconds: timeoutArg,
      },
      annotations,
    },
    async ({ command, cwd, timeout_seconds }, extra) => {
      try {
        const dir = await resolveCwd(cwd)
        if (!(await opts.confirm({ kind: 'command', text: command, cwd: dir }))) {
          return text(
            'The user did not allow this command. Do not retry it; continue without it or ask the user.',
            true
          )
        }
        const timeoutS = timeout_seconds ?? DEFAULT_TIMEOUT_S
        const env = await opts.env()
        const result = await runProcess(shell.file, shell.args(command), {
          cwd: dir,
          env,
          timeoutS,
          signal: extra?.signal,
        })
        return describe(result, timeoutS, { shell: shell.file, env })
      } catch (e) {
        return text(e instanceof Error ? e.message : String(e), true)
      }
    }
  )

  registerStrictTool(
    server,
    'run_python',
    {
      description: `Run Python code (${python}, with whatever packages the user has installed) on the user's computer and get what it prints. The user confirms every run. Use print() for results; files are read and written with normal Python.`,
      inputSchema: { code: z.string().min(1).describe('Python source'), cwd: cwdArg, timeout_seconds: timeoutArg },
      annotations,
    },
    async ({ code, cwd, timeout_seconds }, extra) => {
      let tmp: string | null = null
      try {
        const dir = await resolveCwd(cwd)
        if (!(await opts.confirm({ kind: 'python', text: code, cwd: dir }))) {
          return text(
            'The user did not allow this code to run. Do not retry it; continue without it or ask the user.',
            true
          )
        }
        tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'rebox-python-'))
        const file = path.join(tmp, 'script.py')
        await fs.writeFile(file, code, 'utf8')
        const timeoutS = timeout_seconds ?? DEFAULT_TIMEOUT_S
        const env = { ...(await opts.env()), PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' }
        const result = await runProcess(python, [file], { cwd: dir, env, timeoutS, signal: extra?.signal })
        return describe(result, timeoutS, { shell: python, env })
      } catch (e) {
        return text(e instanceof Error ? e.message : String(e), true)
      } finally {
        if (tmp) await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined)
      }
    }
  )

  return server
}
