import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../util', () => ({
  getLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

const { createFilesServer, FolderSandbox, MAX_READ_CHARS, pageText, previewChange } = await import('./files-server')
const { FilesUndo } = await import('./files-undo')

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

async function connect(allowWrite = true, folders = [shared], undo?: InstanceType<typeof FilesUndo>) {
  const server = await createFilesServer({ folders, allowWrite, undo })
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(clientSide)
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean
      content: { type: string; text: string }[]
      _meta?: Record<string, { id: string; file: string }>
    }
    return {
      error: !!res.isError,
      text: res.content.map((c) => c.text).join('\n'),
      undo: res._meta?.['rebox/undo'],
    }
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
      'run_script',
      'search_files',
    ])
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true)

    const rw = (await connect(true)).client
    const writeTools = (await rw.listTools()).tools.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name)
    expect(writeTools.sort()).toEqual(['create_directory', 'edit_file', 'move_file', 'run_script', 'write_file'])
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

describe('search_files', () => {
  beforeEach(async () => {
    const lines = Array.from({ length: 9 }, (_, i) => `line ${i + 1}: TODO item ${i + 1}`)
    await fs.writeFile(path.join(shared, 'notes', 'many.md'), `${lines.join('\n')}\nFIXME: last\n`)
  })

  it('lists matching lines with numbers, at most 5 per file', async () => {
    const { call } = await connect(false)
    const { text } = await call('search_files', { path: shared, contains: 'todo item' })
    expect(text).toContain(`${path.join(shared, 'notes', 'many.md')}\n    1: line 1: TODO item 1`)
    expect(text).toContain('    5: line 5: TODO item 5\n    … 4 more matching lines')
    expect(text).not.toContain('6: line 6')
  })

  it('searches all files when there is no name pattern, and by regular expression', async () => {
    const { call } = await connect(false)
    const { text } = await call('search_files', { path: shared, contains: '^(fixme|# todo)', regex: true })
    expect(text).toContain('many.md\n    10: FIXME: last')
    expect(text).toContain('todo.md\n    1: # Todo')
    expect(text).not.toContain('node_modules')
  })

  it('rejects a bad regular expression and stops a catastrophic one', async () => {
    const { call } = await connect(false)
    expect((await call('search_files', { path: shared, contains: '(', regex: true })).text).toMatch(
      /Invalid regular expression/
    )
    await fs.writeFile(path.join(shared, 'slow.txt'), `${'a'.repeat(40)}b`)
    const slow = await call('search_files', { path: shared, pattern: 'slow.txt', contains: '(a+)+$', regex: true })
    expect(slow.error).toBe(true)
    expect(slow.text).toMatch(/too slow/)
  })

  it('clips a long line around the match', async () => {
    await fs.writeFile(path.join(shared, 'long.txt'), `${'x'.repeat(1000)}NEEDLE${'y'.repeat(1000)}`)
    const { call } = await connect(false)
    const { text } = await call('search_files', { path: shared, contains: 'needle' })
    expect(text).toMatch(/1: …x+NEEDLEy+…/)
    expect(text.length).toBeLessThan(500)
  })
})

describe('undo', () => {
  let undoDir: string
  beforeEach(() => {
    undoDir = path.join(tmp, 'undo')
  })

  it('reverts write_file, edit_file and move_file', async () => {
    const undo = new FilesUndo(undoDir)
    const { call } = await connect(true, [shared], undo)
    const todo = path.join(shared, 'notes', 'todo.md')

    const edit = await call('edit_file', { path: todo, edits: [{ old_text: 'milk', new_text: 'bread' }] })
    expect(edit.undo?.file).toBe(todo)
    expect(await undo.status(edit.undo?.id ?? '')).toBe('available')
    await undo.revert(edit.undo?.id ?? '')
    expect(await fs.readFile(todo, 'utf8')).toBe('# Todo\n- buy milk\n- call Anna\n')
    expect(await undo.status(edit.undo?.id ?? '')).toBe('reverted')
    await expect(undo.revert(edit.undo?.id ?? '')).rejects.toThrow(/already reverted/)

    const created = await call('write_file', { path: 'notes/new.md', content: 'hi' })
    await undo.revert(created.undo?.id ?? '')
    await expect(fs.access(path.join(shared, 'notes', 'new.md'))).rejects.toThrow()

    const moved = await call('move_file', { source: 'notes/ideas.txt', destination: 'archive/ideas.txt' })
    expect(moved.undo?.file).toBe(path.join(shared, 'archive', 'ideas.txt'))
    await undo.revert(moved.undo?.id ?? '')
    expect(await fs.readFile(path.join(shared, 'notes', 'ideas.txt'), 'utf8')).toBe('rebox: folder access\n')
  })

  it('never overwrites a later change, and skips a write that changes nothing', async () => {
    const undo = new FilesUndo(undoDir)
    const { call } = await connect(true, [shared], undo)
    const todo = path.join(shared, 'notes', 'todo.md')
    const write = await call('write_file', { path: todo, content: 'v2' })
    await fs.writeFile(todo, 'edited by the user')
    expect(await undo.status(write.undo?.id ?? '')).toBe('changed')
    await expect(undo.revert(write.undo?.id ?? '')).rejects.toThrow(/changed after/)
    expect(await fs.readFile(todo, 'utf8')).toBe('edited by the user')

    const same = await call('write_file', { path: todo, content: 'edited by the user' })
    expect(same.error).toBe(false)
    expect(same.undo).toBeUndefined()
  })

  it('drops old copies', async () => {
    const undo = new FilesUndo(undoDir)
    const { call } = await connect(true, [shared], undo)
    const write = await call('write_file', { path: 'notes/todo.md', content: 'v2' })
    await undo.prune(Date.now() + 31 * 24 * 60 * 60 * 1000)
    expect(await undo.status(write.undo?.id ?? '')).toBe('expired')
    expect(await fs.readdir(undoDir)).toEqual([])
    await expect(undo.status('../../etc/passwd')).resolves.toBe('expired')
  })
})

describe('previewChange', () => {
  it('shows the file before and after write_file or edit_file', async () => {
    const todo = path.join(shared, 'notes', 'todo.md')
    expect(
      await previewChange([shared], 'edit_file', { path: todo, edits: [{ old_text: 'milk', new_text: 'bread' }] })
    ).toEqual({ file: todo, before: '# Todo\n- buy milk\n- call Anna\n', after: '# Todo\n- buy bread\n- call Anna\n' })
    expect(await previewChange([shared], 'write_file', { path: 'notes/new.md', content: 'x' })).toEqual({
      file: path.join(shared, 'notes', 'new.md'),
      before: null,
      after: 'x',
    })
  })

  it('reports what would fail, and refuses paths outside', async () => {
    const todo = path.join(shared, 'notes', 'todo.md')
    const missing = await previewChange([shared], 'edit_file', {
      path: todo,
      edits: [{ old_text: 'nope', new_text: '' }],
    })
    expect(missing).toMatchObject({ error: expect.stringMatching(/old_text not found/) })
    const out = await previewChange([shared], 'write_file', { path: path.join(outside, 'x.txt'), content: '' })
    expect(out).toMatchObject({ error: expect.stringMatching(/outside the shared folders/) })
    expect(await previewChange([shared], 'read_file', { path: todo })).toBeNull()
  })
})

describe('run_script', () => {
  it('parses files and returns the last expression and console output', async () => {
    await fs.writeFile(path.join(shared, 'sales.csv'), 'region,amount\nnorth,10\nsouth,5\nnorth,7\n')
    const { call } = await connect(false)
    const res = await call('run_script', {
      code: `
        const rows = readFile('sales.csv').trim().split('\\n').slice(1).map((l) => l.split(','))
        const totals = {}
        for (const [region, amount] of rows) totals[region] = (totals[region] ?? 0) + Number(amount)
        console.log('rows:', rows.length)
        ;({ totals, files: listDir('.').filter((e) => e.type === 'file').map((e) => e.name).sort() })
      `,
    })
    expect(res.error).toBe(false)
    expect(res.text).toContain('Output:\nrows: 3')
    expect(res.text).toContain('"north": 17')
    expect(res.text).toContain('"sales.csv"')
  })

  it('writes only when changes are allowed, and only inside the shared folders', async () => {
    const ro = (await connect(false)).call
    const denied = await ro('run_script', {
      code: "typeof writeFile === 'undefined' ? 'no writeFile' : 'has writeFile'",
    })
    expect(denied.text).toContain('no writeFile')

    const { call } = await connect(true)
    const ok = await call('run_script', { code: "writeFile('out/report.txt', 'total 22'); 'done'" })
    expect(ok.text).toContain(path.join(shared, 'out', 'report.txt'))
    expect(await fs.readFile(path.join(shared, 'out', 'report.txt'), 'utf8')).toBe('total 22')

    const escaped = await call('run_script', { code: "writeFile('escape/pwned.txt', 'x')" })
    expect(escaped.error).toBe(true)
    expect(escaped.text).toMatch(/Access denied/)
    const secret = await call('run_script', { code: `readFile(${JSON.stringify(path.join(outside, 'secret.txt'))})` })
    expect(secret.text).toMatch(/Access denied/)
  })

  it('has no Node APIs and stops runaway scripts', async () => {
    const { call } = await connect(false)
    expect(
      (await call('run_script', { code: "typeof require + ' ' + typeof process + ' ' + typeof fetch" })).text
    ).toContain('undefined undefined undefined')
    const { runScript } = await import('./script-runner')
    const paths = await FolderSandbox.create([shared])
    await expect(runScript('while (true) {}', { paths, allowWrite: false, timeoutMs: 300 })).rejects.toThrow(
      /longer than 0.3 s/
    )
    await expect(
      // a slow runner may hit the time limit before the memory limit; either stops the script
      runScript('const a = []; while (true) a.push("x".repeat(1e6))', { paths, allowWrite: false, timeoutMs: 5000 })
    ).rejects.toThrow(/out of memory|longer than/)
    const err = await call('run_script', { code: 'console.log("before"); undefinedFn()' })
    expect(err.error).toBe(true)
    expect(err.text).toContain('Output:\nbefore')
    expect(err.text).toMatch(/ReferenceError/)
  }, 30_000)
})
