// @vitest-environment node
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chunkMarkdown, DocsIndex, type Passage, words } from './docs-index'
import { createDocsServer, sectionOf } from './docs-server'

let dir: string
let outside: string

async function write(rel: string, text: string) {
  const file = path.join(dir, rel)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, text)
  return file
}

async function connect(folders = [dir]) {
  const server = createDocsServer({ folders, recheckMs: 0 })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(a)
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean }
    return { text: r.content[0].text, isError: r.isError === true }
  }
  return { client, call }
}

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'docs-'))
  outside = await fs.mkdtemp(path.join(os.tmpdir(), 'docs-outside-'))
  await write(
    'notes/server.md',
    `# Server

Overview of the serving setup. The port is mentioned here only in passing, see the config.

## Config

\`\`\`
PORT=8888
MEM_FRACTION=0.75
# not a heading inside the fence
\`\`\`

## Памятка

Доля памяти под кэш задаётся отдельно; память GPU делится между моделями.
`
  )
  await write(
    'notes/journal.md',
    `# Journal

We talked about the port and the memory fraction, and the port again. Port port port, but no values.
`
  )
  await write('projects/plan.txt', 'Plan for the quarter.\n\nShip the reader.\n\nWrite the docs.\n')
  await write('projects/image.png', 'not text')
  await write('.hidden/secret.md', '# Secret\n\nhidden folder')
  await write('node_modules/pkg/README.md', '# pkg\n\nvendored')
  await fs.writeFile(path.join(outside, 'private.md'), '# Private\n\nsecret outside the shared folder')
})

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
  await fs.rm(outside, { recursive: true, force: true })
})

describe('words', () => {
  it('splits identifiers and stems long words', () => {
    expect(words('MEM_FRACTION')).toEqual(expect.arrayContaining(['mem_fraction', 'mem', 'fraction']))
    expect(words('configuration')).toContain('config~')
    expect(words('памяти')).toContain('памят~')
    expect(words('память')).toContain('памят~')
  })
})

describe('long tables', () => {
  it('are cut by rows with the header at the start of every piece', () => {
    const table = [
      '| Name | Qty |',
      '| --- | --- |',
      ...Array.from({ length: 120 }, (_, i) => `| Item number ${i} | ${i} |`),
    ].join('\n')
    const parts = chunkMarkdown(`# T\n\n${table}`)
    expect(parts.length).toBeGreaterThan(1)
    for (const p of parts) expect(p.body.startsWith('| Name | Qty |\n| --- | --- |')).toBe(true)
    expect(parts.flatMap((p) => p.body.split('\n')).filter((l) => l.startsWith('| Item')).length).toBe(120)
  })
})

describe('chunkMarkdown', () => {
  it('keeps the heading trail and ignores # inside code fences', () => {
    const parts = chunkMarkdown('# A\n\nintro\n\n## B\n\n```\n# not a heading\n```\n\n# C\n\nend')
    expect(parts.map((p) => p.title)).toEqual(['A', 'A > B', 'C'])
    expect(parts[1].body).toContain('# not a heading')
  })
})

describe('sectionOf', () => {
  it('returns the section up to the next heading of the same or a higher level', () => {
    const text = '# A\n\n## B\n\nb text\n\n### B1\n\nb1\n\n## C\n\nc'
    expect(sectionOf(text, 'b')).toBe('## B\n\nb text\n\n### B1\n\nb1')
    expect(sectionOf(text, 'zzz')).toBeNull()
  })
})

describe('ranking', () => {
  const passage = (path_: string, title: string, text: string, defines: string[] = []): Passage => ({
    path: path_,
    title,
    text,
    defines,
  })

  it('puts the passage that defines the named setting before one that only talks about it', async () => {
    const { call } = await connect()
    const r = await call('docs_search', { query: 'MEM_FRACTION default', k: 2 })
    expect(r.text.split('---')[0]).toContain('MEM_FRACTION=0.75')
  })

  it('weighs headings and paths above body words', () => {
    const index = new DocsIndex(
      [
        passage(
          'a/x.md',
          '',
          'deploy deploy deploy once mentioned many times in a long body of text about other things'
        ),
        passage('a/deploy.md', 'Deploy', 'short'),
      ],
      new Map()
    )
    expect(index.search('deploy', 1)[0].path).toBe('a/deploy.md')
  })

  it('matches Russian word forms', async () => {
    const { call } = await connect()
    const r = await call('docs_search', { query: 'какая доля память кэш' })
    expect(r.text).toContain('Памятка')
  })
})

describe('docs server', () => {
  it('lists read-only tools', async () => {
    const { client } = await connect()
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(['docs_files', 'docs_read', 'docs_search'])
    for (const t of tools) expect(t.annotations?.readOnlyHint).toBe(true)
  })

  it('indexes md and txt, skipping hidden folders, node_modules and other files', async () => {
    const { call } = await connect()
    const r = await call('docs_files')
    expect(r.text).toContain(`${path.basename(dir)}/notes/server.md`)
    expect(r.text).toContain('plan.txt')
    expect(r.text).not.toContain('secret.md')
    expect(r.text).not.toContain('node_modules')
    expect(r.text).not.toContain('image.png')
  })

  it('searches with the path filter and reports no results', async () => {
    const { call } = await connect()
    expect((await call('docs_search', { query: 'quarter', path: 'projects/' })).text).toContain('plan.txt')
    expect((await call('docs_search', { query: 'quarter', path: 'notes/' })).text).toMatch(/No results/)
    expect((await call('docs_search', { query: 'zzzzqqq' })).text).toMatch(/No results/)
    expect((await call('docs_search', { query: '   ' })).isError).toBe(true)
  })

  it('reads a file, a section, and tells the headings when a section is missing', async () => {
    const { call } = await connect()
    const name = `${path.basename(dir)}/notes/server.md`
    expect((await call('docs_read', { path: name })).text).toContain('# Server')
    const section = await call('docs_read', { path: 'notes/server.md', section: 'config' })
    expect(section.text).toContain('PORT=8888')
    expect(section.text).not.toContain('Памятка')
    const missing = await call('docs_read', { path: name, section: 'nope' })
    expect(missing.isError).toBe(true)
    expect(missing.text).toContain('## Config')
  })

  it('reads only indexed files, never other paths', async () => {
    const { call } = await connect()
    for (const p of [
      path.join(outside, 'private.md'),
      '../../etc/passwd',
      `${path.basename(dir)}/../x.md`,
      '.hidden/secret.md',
    ]) {
      const r = await call('docs_read', { path: p })
      expect(r.isError).toBe(true)
      expect(r.text).not.toContain('secret outside')
      expect(r.text).not.toContain('hidden folder')
    }
  })

  it('does not follow a link out of the shared folder', async () => {
    await fs.symlink(path.join(outside, 'private.md'), path.join(dir, 'notes', 'link.md'))
    await fs.symlink(outside, path.join(dir, 'linked-dir'))
    const { call } = await connect()
    expect((await call('docs_files')).text).not.toContain('link.md')
    expect((await call('docs_search', { query: 'secret outside' })).text).toMatch(/No results/)
  })

  it('sees new and changed files without a restart', async () => {
    const { call } = await connect()
    expect((await call('docs_search', { query: 'zebrafish' })).text).toMatch(/No results/)
    await write('notes/new.md', '# New\n\nThe zebrafish protocol.')
    expect((await call('docs_search', { query: 'zebrafish' })).text).toContain('new.md')
    await fs.rm(path.join(dir, 'notes/new.md'))
    expect((await call('docs_search', { query: 'zebrafish' })).text).toMatch(/No results/)
  })

  it('says so when the folders have no documents', async () => {
    const empty = await fs.mkdtemp(path.join(os.tmpdir(), 'docs-empty-'))
    const { call } = await connect([empty])
    expect((await call('docs_search', { query: 'anything' })).text).toMatch(/No notes or documentation/)
    await fs.rm(empty, { recursive: true })
  })
})

describe('search by meaning', () => {
  // words that mean the same share a dimension: a stand-in for a model that knows synonyms
  const GROUPS = [
    ['soup', 'borscht', 'суп', 'борщ'],
    ['car', 'vehicle', 'машина', 'авто'],
    ['port', 'socket'],
  ]
  const encode = (text: string) => {
    const v = new Float32Array(GROUPS.length)
    for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
      const g = GROUPS.findIndex((group) => group.includes(word))
      if (g >= 0) v[g] += 1
    }
    const norm = Math.hypot(...v)
    return norm ? v.map((x) => x / norm) : v
  }
  const ask = async (query: string, getEncoder: (() => Promise<typeof encode | null>) | undefined) => {
    const server = createDocsServer({ folders: [dir], recheckMs: 0, getEncoder })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(b)
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(a)
    const r = (await client.callTool({ name: 'docs_search', arguments: { query } })) as { content: { text: string }[] }
    return r.content[0].text
  }

  beforeEach(async () => {
    await write('kitchen.md', '# Рецепт\n\nборщ со сметаной')
    await write('garage.md', '# Garage\n\nthe vehicle needs oil')
  })

  it('finds a passage that shares no word with the query, and says so', async () => {
    const text = await ask('soup', async () => encode)
    expect(text).toContain('kitchen.md')
    expect(text).toContain('(meaning 1)')
    expect(text).not.toContain('garage.md')
  })

  it('without the model compares words only, and says that when nothing is found', async () => {
    expect(await ask('soup', async () => null)).toContain('Only words were compared')
    expect(await ask('vehicle', undefined)).toContain('(score ')
    expect(
      await ask('vehicle', async () => {
        throw new Error('broken model')
      })
    ).toContain('garage.md')
  })

  it('keeps the passage that defines a name the query spells out ahead of what is only alike', async () => {
    await write('about.md', '# Sockets\n\nsocket socket socket, nothing is set here')
    const text = await ask('MEM_FRACTION socket', async () => encode)
    expect(text.split('---')[0]).toContain('MEM_FRACTION=0.75')
  })

  it('takes up a file that changed', async () => {
    const getEncoder = async () => encode
    const server = createDocsServer({ folders: [dir], recheckMs: 0, getEncoder })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(b)
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(a)
    const search = async () =>
      (
        (await client.callTool({ name: 'docs_search', arguments: { query: 'soup' } })) as {
          content: { text: string }[]
        }
      ).content[0].text
    expect(await search()).toContain('kitchen.md')
    await write('kitchen.md', '# Рецепт\n\nтолько чай, без всего остального')
    expect(await search()).not.toContain('kitchen.md')
  })
})
