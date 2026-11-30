import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../util', () => ({
  getLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

const { createFilesServer, FolderSandbox, MAX_READ_CHARS, pageText } = await import('./files-server')

let tmp: string
let shared: string
let outside: string

beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rebox-files-')))
  shared = path.join(tmp, 'shared')
  outside = path.join(tmp, 'outside')
  await fs.mkdir(path.join(shared, 'notes'), { recursive: true })
  await fs.mkdir(path.join(shared, 'node_modules', 'pkg'), { recursive: true })
  await fs.mkdir(outside)
  await fs.writeFile(path.join(shared, 'notes', 'todo.md'), '# Todo\n- buy milk\n- call Anna\n')
  await fs.writeFile(path.join(shared, 'notes', 'ideas.txt'), 'rebox: folder access\n')
  await fs.writeFile(path.join(shared, 'node_modules', 'pkg', 'todo.md'), 'skip me')
  await fs.writeFile(path.join(shared, 'blob.bin'), new Uint8Array([1, 0, 2, 3]))
  await fs.writeFile(path.join(outside, 'secret.txt'), 'top secret')
  await fs.symlink(outside, path.join(shared, 'escape'))
})

afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

async function connect(allowWrite = true, folders = [shared]) {
  const server = await createFilesServer({ folders, allowWrite })
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(clientSide)
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean
      content: { type: string; text: string }[]
    }
    return { error: !!res.isError, text: res.content.map((c) => c.text).join('\n') }
  }
  return { client, call }
}

describe('FolderSandbox', () => {
  it('keeps paths inside the shared folders', async () => {
    const sandbox = await FolderSandbox.create([shared, path.join(tmp, 'missing')])
    expect(sandbox.roots).toEqual([shared])
    expect(await sandbox.resolve(path.join(shared, 'notes', 'todo.md'), true)).toBe(
      path.join(shared, 'notes', 'todo.md')
    )
    expect(await sandbox.resolve('notes/todo.md', true)).toBe(path.join(shared, 'notes', 'todo.md'))
    expect(await sandbox.resolve('new/dir/file.md', false)).toBe(path.join(shared, 'new', 'dir', 'file.md'))
  })

  it.each([
    ['../outside/secret.txt', true],
    ['escape/secret.txt', true],
    ['escape/new.txt', false],
  ])('denies %s (via .. or a symlink)', async (p, mustExist) => {
    const sandbox = await FolderSandbox.create([shared])
    await expect(sandbox.resolve(p, mustExist)).rejects.toThrow(/Access denied/)
  })

  it('denies absolute paths elsewhere and a folder that merely shares a prefix', async () => {
    await fs.mkdir(`${shared}-other`)
    const sandbox = await FolderSandbox.create([shared])
    await expect(sandbox.resolve(path.join(outside, 'secret.txt'), true)).rejects.toThrow(/Access denied/)
    await expect(sandbox.resolve(`${shared}-other`, true)).rejects.toThrow(/Access denied/)
  })

  it('refuses everything when no folder is shared', async () => {
    const sandbox = await FolderSandbox.create([])
    await expect(sandbox.resolve('/etc/passwd', true)).rejects.toThrow(/No folders are shared/)
  })
})

describe('pageText', () => {
  it('pages by lines and tells how to continue', () => {
    const text = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n')
    expect(pageText(text)).toBe(text)
    expect(pageText(text, 3, 2)).toBe('line 3\nline 4\n\n[Lines 3–4 of 10. Call read_file with offset=5 to continue.]')
    expect(pageText(text, 20)).toMatch(/past the end/)
  })

  it('stops at the character budget', () => {
    const big = Array.from({ length: 5 }, () => 'x'.repeat(MAX_READ_CHARS / 2 - 10)).join('\n')
    expect(pageText(big)).toMatch(/\[Lines 1–2 of 5\. Call read_file with offset=3 to continue\.\]$/)
  })
})

describe('files MCP server', () => {
  it('marks read tools read-only and hides write tools in read-only mode', async () => {
    const { client } = await connect(false)
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual([
      'get_file_info',
      'list_directory',
      'list_folders',
      'read_file',
      'search_files',
    ])
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true)

    const rw = (await connect(true)).client
    const writeTools = (await rw.listTools()).tools.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name)
    expect(writeTools.sort()).toEqual(['create_directory', 'edit_file', 'move_file', 'write_file'])
  })

  it('lists, reads and searches', async () => {
    const { call } = await connect()
    expect((await call('list_folders')).text).toContain(shared)
    const listing = (await call('list_directory', { path: shared })).text
    expect(listing).toContain('[DIR]  notes/')
    expect(listing).toContain('[FILE] blob.bin (4 B)')
    expect((await call('read_file', { path: 'notes/todo.md' })).text).toBe('# Todo\n- buy milk\n- call Anna\n')
    expect((await call('read_file', { path: 'blob.bin' })).text).toMatch(/binary file/)
    const found = (await call('search_files', { path: shared, pattern: '*.md' })).text
    expect(found).toBe(path.join(shared, 'notes', 'todo.md'))
    const byText = (await call('search_files', { path: shared, pattern: 'i', contains: 'FOLDER' })).text
    expect(byText).toBe(`${path.join(shared, 'notes', 'ideas.txt')}\n    1: rebox: folder access`)
  })

  it('returns an error result for paths outside, without touching them', async () => {
    const { call } = await connect()
    const read = await call('read_file', { path: path.join(outside, 'secret.txt') })
    expect(read.error).toBe(true)
    expect(read.text).toMatch(/Access denied/)
    expect((await call('write_file', { path: 'escape/pwned.txt', content: 'x' })).error).toBe(true)
    await expect(fs.access(path.join(outside, 'pwned.txt'))).rejects.toThrow()
  })

  it('writes, edits, creates folders and moves', async () => {
    const { call } = await connect()
    expect((await call('write_file', { path: 'drafts/plan.md', content: 'step one\nstep two\n' })).text).toMatch(
      /^Created/
    )
    expect(await fs.readFile(path.join(shared, 'drafts', 'plan.md'), 'utf8')).toBe('step one\nstep two\n')

    const edit = await call('edit_file', {
      path: 'drafts/plan.md',
      edits: [{ old_text: 'step two', new_text: 'step 2' }],
    })
    expect(edit.text).toMatch(/Applied 1 edit/)
    expect(await fs.readFile(path.join(shared, 'drafts', 'plan.md'), 'utf8')).toBe('step one\nstep 2\n')

    const ambiguous = await call('edit_file', { path: 'drafts/plan.md', edits: [{ old_text: 'step', new_text: 'x' }] })
    expect(ambiguous.error).toBe(true)
    expect(ambiguous.text).toMatch(/more than once/)

    expect((await call('create_directory', { path: 'archive/2026' })).error).toBe(false)
    expect((await call('move_file', { source: 'drafts/plan.md', destination: 'archive/2026/plan.md' })).error).toBe(
      false
    )
    await expect(fs.access(path.join(shared, 'archive', '2026', 'plan.md'))).resolves.toBeUndefined()
    expect((await call('move_file', { source: shared, destination: 'x' })).text).toMatch(/shared folder itself/)
  })
})
