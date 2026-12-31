import { beforeEach, describe, expect, it, vi } from 'vitest'

const controller = vi.hoisted(() => ({
  search: vi.fn(),
  getFilesMeta: vi.fn(async () => []),
  readFileChunks: vi.fn(async () => [{ fileId: 11, filename: 'doc-1.md', chunkIndex: 0, text: 'text 1' }]),
  readSection: vi.fn(async (_kb: number, _file: number, section: string) =>
    section === 'none'
      ? { found: false, outline: [] }
      : { found: true, filename: 'doc-1.md', section, chunkIndexes: [4, 5], text: 'a section', truncated: false }
  ),
  listFilesPaginated: vi.fn(async (kbId: number) => [
    { id: kbId * 10 + 1, filename: `doc-${kbId}.md`, status: 'done', chunk_count: 3 },
  ]),
}))
vi.mock('@/platform', () => ({ default: { getKnowledgeBaseController: () => controller } }))

import { createSourceRegistry } from '@shared/sources'
import { getToolSet, makeScope, pickKb } from './knowledge-base'

const hit = (kb: number, score: number) => ({
  id: kb * 100 + score,
  score,
  text: `text ${kb}`,
  fileId: kb * 10 + 1,
  filename: `doc-${kb}.md`,
  mimeType: 'text/markdown',
  chunkIndex: 0,
})

const run = (t: unknown, input: unknown) =>
  (t as { execute: (i: unknown, o: unknown) => Promise<unknown> }).execute(input, {})

describe('knowledge base toolset', () => {
  beforeEach(() => {
    controller.search.mockReset()
    controller.getFilesMeta.mockClear()
  })

  it('with one knowledge base works as before: no extra argument, results unlabelled', async () => {
    controller.search.mockResolvedValue([hit(1, 0.9)])
    const set = await getToolSet([{ id: 1, name: 'Notes' }])
    expect(set.description).toContain('## Knowledge Base: "Notes"')
    expect(Object.keys((set.tools.list_files as any).inputSchema.shape)).toEqual(['page', 'pageSize'])
    const res = (await run(set.tools.query_knowledge_base, { query: 'q' })) as Array<Record<string, unknown>>
    expect(res).toHaveLength(1)
    expect(res[0].knowledge_base).toBeUndefined()
    expect(controller.search).toHaveBeenCalledWith(1, 'q')
  })

  it('searches all attached knowledge bases, labels each result, best first', async () => {
    controller.search.mockImplementation(async (id: number) => (id === 1 ? [hit(1, 0.5)] : [hit(2, 0.8)]))
    const set = await getToolSet([
      { id: 1, name: 'Notes' },
      { id: 2, name: 'Manuals' },
    ])
    expect(set.description).toContain('### "Notes"')
    expect(set.description).toContain('### "Manuals"')
    const res = (await run(set.tools.query_knowledge_base, { query: 'q' })) as Array<Record<string, unknown>>
    expect(res.map((r) => r.knowledge_base)).toEqual(['Manuals', 'Notes'])
  })

  it('searches one knowledge base when named, and says so for an unknown name', async () => {
    controller.search.mockResolvedValue([hit(2, 0.8)])
    const set = await getToolSet([
      { id: 1, name: 'Notes' },
      { id: 2, name: 'Manuals' },
    ])
    await run(set.tools.query_knowledge_base, { query: 'q', knowledge_base: 'Manuals' })
    expect(controller.search).toHaveBeenCalledTimes(1)
    expect(controller.search).toHaveBeenCalledWith(2, 'q')
    expect(await run(set.tools.query_knowledge_base, { query: 'q', knowledge_base: 'Nope' })).toMatch(/Unknown/)
    expect(Object.keys((set.tools.list_files as any).inputSchema.shape)).toContain('knowledge_base')
  })

  it('file tools need the knowledge base and use its id', async () => {
    const set = await getToolSet([
      { id: 1, name: 'Notes' },
      { id: 2, name: 'Manuals' },
    ])
    expect(await run(set.tools.get_files_meta, { fileIds: [21] })).toMatch(/Say which knowledge base/)
    await run(set.tools.get_files_meta, { fileIds: [21], knowledge_base: 'Manuals' })
    expect(controller.getFilesMeta).toHaveBeenCalledWith(2, [21])
  })

  it('gives each passage a number, the same one however it is found, and tells how to use it', async () => {
    controller.search.mockResolvedValue([hit(1, 0.9)])
    const set = await getToolSet([{ id: 1, name: 'Notes' }], createSourceRegistry([]))
    expect(set.description).toContain('source number')
    const numbers = (r: unknown) => (r as { source?: number }[]).map((x) => x.source)
    expect(numbers(await run(set.tools.query_knowledge_base, { query: 'q' }))).toEqual([1])
    const chunks = { chunks: [{ fileId: 11, chunkIndex: 0 }] }
    expect(numbers(await run(set.tools.read_file_chunks, chunks))).toEqual([1])
    expect(await run(set.tools.read_section, { fileId: 11, section: 'A' })).toMatchObject({ source: 2, fileId: 11 })
    expect(await run(set.tools.read_section, { fileId: 11, section: 'none' })).toEqual({ found: false, outline: [] })
  })

  it('tells knowledge bases with the same name apart', () => {
    const scope = makeScope([
      { id: 1, name: 'Docs' },
      { id: 2, name: 'Docs' },
      { id: 3, name: 'Notes' },
    ])
    expect(scope.labels).toEqual(['Docs (#1)', 'Docs (#2)', 'Notes'])
    expect(pickKb(scope, 'Docs (#2)')).toEqual({ id: 2, name: 'Docs' })
  })
})

describe('the schema of the search tool does not change with the number of knowledge bases', () => {
  it('has one description for one knowledge base and for several (the prompt cache depends on it)', async () => {
    const { queryKnowledgeBaseTool } = await import('./knowledge-base')
    const one = makeScope([{ id: 1, name: 'A' }] as never)
    const two = makeScope([
      { id: 1, name: 'A' },
      { id: 2, name: 'B' },
    ] as never)
    // biome-ignore lint/suspicious/noExplicitAny: reading the description of a tool
    expect((queryKnowledgeBaseTool(one) as any).description).toBe((queryKnowledgeBaseTool(two) as any).description)
  })
})
