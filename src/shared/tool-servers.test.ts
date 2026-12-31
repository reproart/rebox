import { describe, expect, it } from 'vitest'
import { switchedOff, toolServers } from './tool-servers'
import type { Message } from './types'

const answer = (over: Partial<Message>): Message => ({ id: 'm', role: 'assistant', contentParts: [], ...over })
const call = (toolName: string) => ({
  type: 'tool-call' as const,
  state: 'result' as const,
  toolCallId: 'c',
  toolName,
  args: {},
})

describe('the groups of tools', () => {
  it('are the servers, the web and the knowledge base', () => {
    expect(
      toolServers(['mcp__files__read_file', 'mcp__files__list_folders', 'mcp__docs__search', 'web_search', 'calculate'])
    ).toEqual(['files', 'docs', 'web search'])
  })
  it('that were there or used before and are not there now', () => {
    const before = [
      answer({ seen: { servers: ['files', 'docs'] } as Message['seen'] }),
      answer({ contentParts: [call('query_knowledge_base'), call('mcp__files__read_file')] }),
    ]
    expect(switchedOff(before, ['docs'])).toEqual(['files', 'knowledge base'])
    expect(switchedOff(before, ['docs', 'files', 'knowledge base'])).toEqual([])
    expect(switchedOff([answer({})], [])).toEqual([])
  })
})
