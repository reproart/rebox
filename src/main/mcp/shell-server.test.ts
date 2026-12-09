import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createShellServer, notFoundHint, type ShellRun } from './shell-server'

const hasPython = (() => {
  try {
    execFileSync('python3', ['--version'])
    return true
  } catch {
    return false
  }
})()

let dir: string
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rebox-shell-')))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

async function connect(answer = true) {
  const confirm = vi.fn(async (_run: ShellRun) => answer)
  const server = createShellServer({ confirm, env: async () => process.env, defaultCwd: () => dir })
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(clientSide)
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] }
    return { error: !!res.isError, text: res.content.map((c) => c.text).join('\n') }
  }
  return { call, confirm, client }
}

describe.skipIf(process.platform === 'win32')('Shell MCP server', () => {
  it('asks before running, then runs in the default folder and reports the exit code', async () => {
    const { call, confirm } = await connect()
    const { text, error } = await call('run_command', { command: 'pwd; echo hi >&2; exit 3' })
    expect(confirm).toHaveBeenCalledWith({ kind: 'command', text: 'pwd; echo hi >&2; exit 3', cwd: dir })
    expect(error).toBe(true)
    expect(text).toContain('Exit code: 3')
    expect(text).toContain(dir)
    expect(text).toContain('hi')
  })

  it('says which shell and PATH ran when a program is not found', async () => {
    const { call } = await connect()
    const { text, error } = await call('run_command', { command: 'definitely-not-a-program-xyz' })
    expect(error).toBe(true)
    expect(text).toContain('Exit code: 127')
    expect(text).toContain('A program was not found. Shell:')
    expect(text).toContain(String(process.env.PATH).slice(0, 40))
  })

  it('adds no hint to an ordinary failure', async () => {
    const { call } = await connect()
    expect((await call('run_command', { command: 'exit 3' })).text).not.toContain('was not found')
  })

  it('runs nothing when the user says no', async () => {
    const { call } = await connect(false)
    const marker = path.join(dir, 'ran')
    const { text, error } = await call('run_command', { command: `touch ${marker}` })
    expect(error).toBe(true)
    expect(text).toMatch(/did not allow/)
    expect(fs.existsSync(marker)).toBe(false)
  })

  it('stops a command at the timeout, with its children', async () => {
    const { call } = await connect()
    const started = Date.now()
    const { text } = await call('run_command', { command: 'sleep 30 & sleep 30', timeout_seconds: 1 })
    expect(text).toMatch(/Stopped after 1 s/)
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  it('refuses a working folder that does not exist', async () => {
    const { call, confirm } = await connect()
    const { text } = await call('run_command', { command: 'ls', cwd: path.join(dir, 'missing') })
    expect(text).toMatch(/Not a folder/)
    expect(confirm).not.toHaveBeenCalled()
  })

  it.skipIf(!hasPython)('runs Python code from a temporary file', async () => {
    const { call, confirm } = await connect()
    const code = 'import os\nprint("sum", sum(range(10)), os.getcwd())'
    const { text, error } = await call('run_python', { code })
    expect(confirm).toHaveBeenCalledWith({ kind: 'python', text: code, cwd: dir })
    expect(error).toBe(false)
    expect(text).toContain(`sum 45 ${dir}`)
  })
})

describe('notFoundHint', () => {
  const where = { shell: '/bin/zsh', env: { Path: 'C:\\tools;C:\\bin' } as NodeJS.ProcessEnv }
  it('recognizes exit 127, cmd 9009 and a missing executable, and reads Path in any case', () => {
    expect(notFoundHint({ exitCode: 127, output: '' }, where)).toContain('C:\\tools;C:\\bin')
    expect(notFoundHint({ exitCode: 9009, output: '' }, where)).toContain('/bin/zsh')
    expect(notFoundHint({ exitCode: null, output: 'spawn python3 ENOENT' }, where)).toContain('not found')
    expect(notFoundHint({ exitCode: 1, output: 'boom' }, where)).toBe('')
  })
  it('cuts a very long PATH', () => {
    const hint = notFoundHint({ exitCode: 127, output: '' }, { shell: 'sh', env: { PATH: 'a:'.repeat(1000) } })
    expect(hint).toContain('…')
    expect(hint.length).toBeLessThan(1300)
  })
})
