// @vitest-environment node
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

vi.mock('../util', () => ({ getLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }))

import { createFilesServer } from './files-server'
import { normalizeArgs, registerStrictTool, unknownParametersMessage } from './tool-args'

describe('normalizeArgs', () => {
  it('keeps the real parameters', () => {
    expect(normalizeArgs({ path: '/a', offset: 3 }, ['path', 'offset', 'limit'])).toEqual({
      args: { path: '/a', offset: 3 },
      unknown: [],
    })
  })

  it('takes the usual other names for the parameter the tool has', () => {
    const r = normalizeArgs({ path: '/a', lineOffset: 141, maxLines: 140 }, ['path', 'offset', 'limit'])
    expect(r).toEqual({ args: { path: '/a', offset: 141, limit: 140 }, unknown: [] })
    expect(normalizeArgs({ file_path: '/a', start_line: 2 }, ['path', 'offset']).args).toEqual({
      path: '/a',
      offset: 2,
    })
  })

  it('does not rename to a parameter the tool does not have', () => {
    expect(normalizeArgs({ lineOffset: 1 }, ['path']).unknown).toEqual(['lineOffset'])
  })

  it('does not let an alias override the real parameter', () => {
    const r = normalizeArgs({ offset: 5, lineOffset: 9 }, ['offset'])
    expect(r.args).toEqual({ offset: 5 })
    expect(r.unknown).toEqual(['lineOffset'])
  })

  it('reports the parameters it does not know', () => {
    expect(normalizeArgs({ path: '/a', colour: 'red' }, ['path']).unknown).toEqual(['colour'])
    expect(unknownParametersMessage('read_file', ['colour'], ['path', 'offset'])).toBe(
      'The call to read_file was not run: unknown parameter "colour". Parameters of read_file: path, offset. Call it again with these names.'
    )
  })
})

describe('registerStrictTool', () => {
  async function connect() {
    const server = new McpServer({ name: 't', version: '1' })
    const seen: unknown[] = []
    registerStrictTool(
      server,
      'echo',
      { description: 'echo', inputSchema: { text: z.string(), offset: z.number().optional() } },
      (args: unknown) => {
        seen.push(args)
        return { content: [{ type: 'text', text: 'ran' }] }
      }
    )
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(b)
    const client = new Client({ name: 'c', version: '1' })
    await client.connect(a)
    return { client, seen }
  }

  it('still advertises the parameters of the tool', async () => {
    const { client } = await connect()
    const tool = (await client.listTools()).tools[0]
    expect(Object.keys((tool.inputSchema as { properties: object }).properties)).toEqual(['text', 'offset'])
    expect((tool.inputSchema as { required?: string[] }).required).toEqual(['text'])
  })

  it('runs with the corrected arguments', async () => {
    const { client, seen } = await connect()
    await client.callTool({ name: 'echo', arguments: { text: 'hi', lineOffset: 7 } })
    expect(seen).toEqual([{ text: 'hi', offset: 7 }])
  })

  it('does not run the tool for a parameter it cannot place, and says which ones exist', async () => {
    const { client, seen } = await connect()
    const r = (await client.callTool({ name: 'echo', arguments: { text: 'hi', whatever: 1 } })) as {
      isError?: boolean
      content: { text: string }[]
    }
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toContain('unknown parameter "whatever"')
    expect(r.content[0].text).toContain('text, offset')
    expect(seen).toEqual([])
  })

  it('still checks the types of the real parameters', async () => {
    const { client, seen } = await connect()
    const r = (await client.callTool({ name: 'echo', arguments: { text: 'hi', offset: 'x' } })) as { isError?: boolean }
    expect(r.isError).toBe(true)
    expect(seen).toEqual([])
  })
})

describe('read_file with a mistaken name for the first line (the reported bug)', () => {
  let dir: string
  beforeEach(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'rebox-args-')))
    await fs.writeFile(path.join(dir, 'long.md'), Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join('\n'))
  })
  afterEach(() => fs.rm(dir, { recursive: true, force: true }))

  async function call(args: Record<string, unknown>) {
    const server = await createFilesServer({ folders: [dir], allowWrite: false })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(b)
    const client = new Client({ name: 'c', version: '1' })
    await client.connect(a)
    const r = (await client.callTool({ name: 'read_file', arguments: args })) as {
      isError?: boolean
      content: { text: string }[]
    }
    return { error: !!r.isError, text: r.content[0].text }
  }

  it('reads from the line asked for when the parameter is called lineOffset', async () => {
    const r = await call({ path: path.join(dir, 'long.md'), lineOffset: 141, limit: 140 })
    expect(r.error).toBe(false)
    expect(r.text.startsWith('line 141\n')).toBe(true)
    expect(r.text).toContain('line 280')
    expect(r.text).not.toContain('line 140\n')
  })

  it('does the same with offset', async () => {
    const r = await call({ path: path.join(dir, 'long.md'), offset: 141, limit: 140 })
    expect(r.text.startsWith('line 141\n')).toBe(true)
  })

  it('refuses a parameter it cannot place instead of reading the file from the start', async () => {
    const r = await call({ path: path.join(dir, 'long.md'), skipLines: 140 })
    expect(r.error).toBe(true)
    expect(r.text).toContain('unknown parameter "skipLines"')
    expect(r.text).toContain('path, offset, limit, entry')
  })
})
