import { describe, expect, it } from 'vitest'
import { argumentsOf, groupsRead, mediated, toolGroup, unmediated, usesToolsOnDemand } from './tools-on-demand'
import type { Message } from './types'

describe('a call through call_tool', () => {
  it('goes out and comes back the same, and what is declared is left alone', () => {
    const sent = mediated({ toolName: 'mcp__files__read_file', args: { path: 'a' } })
    expect(sent).toEqual({ toolName: 'call_tool', input: { name: 'mcp__files__read_file', arguments: { path: 'a' } } })
    expect(unmediated(sent.toolName, sent.input)).toEqual({ toolName: 'mcp__files__read_file', args: { path: 'a' } })
    expect(mediated({ toolName: 'calculate', args: { code: '1' } })).toEqual({
      toolName: 'calculate',
      input: { code: '1' },
    })
    expect(unmediated('calculate', { name: 'x' })).toEqual({ toolName: 'calculate', args: { name: 'x' } })
  })
  it('goes back with the name the model gave, and as text where it was text', () => {
    const { args, ...part } = unmediated(
      'call_tool',
      { name: 'read_file', arguments: '{"path":"a"}' },
      (n) => `mcp__files__${n}`
    )
    expect(part).toEqual({ toolName: 'mcp__files__read_file', calledAs: 'read_file' })
    expect(mediated({ ...part, args }).input).toEqual({ name: 'read_file', arguments: { path: 'a' } })
    expect(mediated({ ...part, args }, true).input).toEqual({ name: 'read_file', arguments: '{"path":"a"}' })
  })
  it('takes arguments as text, and keeps what is no JSON for the message about it', () => {
    expect(unmediated('call_tool', { name: 'web_search', arguments: '{"query":"q"}' }).args).toEqual({ query: 'q' })
    expect(argumentsOf('')).toEqual({})
    expect(argumentsOf(undefined)).toEqual({})
    expect(argumentsOf('{"query":')).toBe('{"query":')
    expect(unmediated('call_tool', {})).toEqual({ toolName: 'call_tool', args: {} })
  })
})

it('puts tools in groups by their server, or by what they are for', () => {
  const names = ['mcp__my_db__query', 'task_create', 'search_notes', 'web_search', 'read_book', 'app_help']
  expect(names.map(toolGroup)).toEqual(['my_db', 'tasks', 'notes', 'web', 'book', 'app_help'])
})

it('knows the groups that were read', () => {
  const call = (group: string, state = 'result') => ({
    type: 'tool-call',
    state,
    toolName: 'tool_help',
    args: { group },
  })
  const message = { id: 'm', role: 'assistant', contentParts: [call('Files'), call('docs', 'error')] }
  expect([...groupsRead([message as unknown as Message])]).toEqual(['files'])
})

describe('the way of a chat', () => {
  const answer = (provider: string, onDemand?: boolean) =>
    ({ id: 'm', role: 'assistant', aiProvider: provider, seen: { onDemand }, contentParts: [] }) as unknown as Message
  const way = (o: Partial<Parameters<typeof usesToolsOnDemand>[0]>) =>
    usesToolsOnDemand({ app: true, provider: 'p', ownComputer: false, messages: [], ...o })
  it('is that of the app for a new one, but not on the own computer', () => {
    expect(way({})).toBe(true)
    expect(way({ app: undefined })).toBe(false)
    expect(way({ ownComputer: true })).toBe(false)
  })
  it('stays as it began, until the chat says otherwise', () => {
    expect(way({ messages: [answer('p', undefined)] })).toBe(false)
    expect(way({ app: false, messages: [answer('p', true)] })).toBe(true)
    // another provider has no cache of this chat
    expect(way({ messages: [answer('other', undefined)] })).toBe(true)
    expect(way({ chat: true, messages: [answer('p', undefined)] })).toBe(true)
    expect(way({ chat: false, messages: [answer('p', true)] })).toBe(false)
  })
})
