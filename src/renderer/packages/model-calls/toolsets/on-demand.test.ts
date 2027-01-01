import { TOOL_RESULT_UI_KEY } from '@shared/tool-result-ui'
import { asSchema, jsonSchema, type ToolSet, tool } from 'ai'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { putOnDemand } from './on-demand'

const mcp = (description: string, properties: Record<string, unknown>, required: string[], execute = vi.fn()) =>
  ({ description, inputSchema: jsonSchema({ type: 'object', properties, required } as never), execute }) as never
const read = vi.fn(async (a: { path: string }) => `text of ${a.path}`)
const search = vi.fn(async (a: unknown) => a)
const all = (): ToolSet => ({
  mcp__files__read_file: mcp('Read a file.', { path: { type: 'string' } }, ['path'], read),
  mcp__files__find: mcp('Find.', { where: { type: 'object', properties: {} } }, []),
  mcp__my_db__q1: mcp('Run a query. It may take long.', { spec: { type: 'object' } }, []),
  web_search: tool({
    description: 'Search',
    inputSchema: z.object({
      query: z.string(),
      limit: z.number().int().default(5),
      kind: z.enum(['a', 'b']).optional(),
    }),
    execute: search,
  }),
  calculate: tool({ description: 'JS', inputSchema: z.object({ code: z.string() }), execute: async () => 1 }),
  delegate_task: {
    description: 'Agent',
    inputSchema: z.object({ task: z.string() }),
    execute: async function* ({ task }: { task: string }) {
      yield { step: 1 }
      yield { report: task }
    },
    toModelOutput: ({ output }: { output: { report: string } }) => ({ type: 'text', value: output.report }),
  } as never,
})
const put = (tools = all(), more = {}) => putOnDemand(tools, { read: new Set(), ...more })
// biome-ignore lint/suspicious/noExplicitAny: tool() executes are typed loosely
const run = (tools: ToolSet, name: string, input: unknown): any =>
  (tools[name] as any).execute(input, { toolCallId: 't', messages: [] })
const front = (tools: ToolSet) =>
  JSON.stringify(Object.entries(tools).map(([n, t]) => [n, t.description, asSchema(t.inputSchema as never).jsonSchema]))

describe('tools on request', () => {
  it('declare the same whatever is connected', async () => {
    const { calculate, web_search } = all()
    const few = await put({ calculate, web_search })
    const many = await put()
    expect(Object.keys(many.tools)).toEqual(['tool_help', 'call_tool', 'calculate'])
    expect(front(few.tools)).toBe(front(many.tools))
    expect(few.list).not.toBe(many.list)
    expect((await put({ calculate })).list).toBe('')
  })

  it('are listed with what they take when that is short, and by name when it is not', async () => {
    const { list } = await put(undefined, { read: new Set(['files']) })
    expect(list).toContain('- web: web_search(query: string, limit?: integer, kind?: "a"|"b")')
    expect(list).toContain('- files (full names: mcp__files__…) [parameters read above]: read_file, find')
    // the names of a server of one's own may not tell
    expect(list).toContain('- my_db (full names: mcp__my_db__…): q1 – Run a query.')
    expect(list).toContain('- delegate_task: delegate_task(task: string)')
  })

  it('tell what a group takes, by its name or that of a tool', async () => {
    const { tools } = await put()
    const help = await run(tools, 'tool_help', { group: 'Files' })
    expect(help).toContain('mcp__files__read_file\nRead a file.\nparameters: {"type":"object"')
    expect(help).toContain('mcp__files__find')
    expect(await run(tools, 'tool_help', { group: 'read_file' })).toBe(help)
    await expect(run(tools, 'tool_help', { group: 'shell' })).rejects.toThrow('Groups: files, my_db, web')
  })

  it('run by their full or short name, with their own check and defaults', async () => {
    const { tools } = await put()
    expect(await run(tools, 'call_tool', { name: 'mcp__files__read_file', arguments: { path: 'a' } })).toBe('text of a')
    expect(await run(tools, 'call_tool', { name: 'read_file', arguments: '{"path":"b"}' })).toBe('text of b')
    await run(tools, 'call_tool', { name: 'web_search', arguments: { query: 'q' } })
    expect(search.mock.calls[0][0]).toEqual({ query: 'q', limit: 5 })
  })

  it('say what is wrong with a call, and do not run it', async () => {
    const { tools } = await put()
    read.mockClear()
    const call = (input: unknown) => run(tools, 'call_tool', input)
    await expect(call({ name: 'read_file', arguments: {} })).rejects.toThrow(/path missing[\s\S]*parameters: /)
    await expect(call({ name: 'read_file', arguments: '{"path":' })).rejects.toThrow('an object is expected')
    await expect(call({ name: 'web_search', arguments: { query: 5 } })).rejects.toThrow('do not fit')
    expect(() => call({ name: 'shell_run', arguments: {} })).toThrow('switched off')
    // what is declared is not behind it
    expect(() => call({ name: 'calculate', arguments: {} })).toThrow('There is no tool')
    expect(read).not.toHaveBeenCalled()
  })

  it('give the steps of the agent as they come', async () => {
    const { tools } = await put()
    const seen: unknown[] = []
    for await (const part of run(tools, 'call_tool', { name: 'delegate_task', arguments: { task: 'x' } }))
      seen.push(part)
    expect(seen).toEqual([{ step: 1 }, { report: 'x' }])
  })

  it('give the model what the tool itself would, without what is for the card', async () => {
    const { tools } = await put()
    const out = (name: string, output: unknown) =>
      // biome-ignore lint/suspicious/noExplicitAny: only the output matters
      (tools.call_tool as any).toModelOutput({ toolCallId: 't', input: { name, arguments: {} }, output })
    expect(out('delegate_task', { report: 'done' })).toEqual({ type: 'text', value: 'done' })
    expect(out('read_file', { a: 1, [TOOL_RESULT_UI_KEY]: { undo: 1 } })).toEqual({ type: 'json', value: { a: 1 } })
    expect(out('read_file', 'text')).toEqual({ type: 'text', value: 'text' })
  })

  it('take the arguments as text for Gemini', async () => {
    const schema = async (argumentsAsText: boolean) => {
      const { tools } = await put(undefined, { argumentsAsText })
      return (
        asSchema(tools.call_tool.inputSchema as never).jsonSchema as { properties: Record<string, { type: string }> }
      ).properties.arguments.type
    }
    expect([await schema(true), await schema(false)]).toEqual(['string', 'object'])
  })
})
