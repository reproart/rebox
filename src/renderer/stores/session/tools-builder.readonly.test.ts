import type { ModelInterface } from '@shared/models/types'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/stores/settingActions', () => ({
  getExtensionSettings: () => ({ webSearch: { provider: 'bing' } }),
}))
vi.mock('@/packages/mcp/controller', () => ({
  mcpController: {
    getAvailableTools: () => ({
      mcp__files__read_file: { description: 'read' },
      mcp__files__write_file: { description: 'write' },
      mcp__shell__run_command: { description: 'shell' },
      mcp__docs__search_docs: { description: 'docs' },
      mcp__thirdparty__lookup: { description: 'third-party tool without a read-only mark' },
    }),
    getReadOnlyToolNames: () => new Set(['mcp__files__read_file', 'mcp__docs__search_docs']),
  },
}))

const { buildToolsForSession } = await import('./tools-builder')

const model = {
  name: 'mock',
  modelId: 'mock-model',
  isSupportVision: () => false,
  isSupportToolUse: () => true,
  isSupportSystemMessage: () => true,
  chat: vi.fn(),
  chatStream: vi.fn(),
  paint: vi.fn(),
} as unknown as ModelInterface

describe('buildToolsForSession with readOnlyTools (messages from Telegram)', () => {
  it('keeps only tools their servers declare read-only: no Shell, no file changes, no unmarked tool', async () => {
    const { tools, agentTools } = await buildToolsForSession(model, {
      webBrowsing: false,
      messages: [],
      readOnlyTools: true,
    })
    const names = Object.keys(tools).filter((n) => n.startsWith('mcp__'))
    expect(names.sort()).toEqual(['mcp__docs__search_docs', 'mcp__files__read_file'])
    // the sub-agent and the second pass get no more than the chat has
    expect(
      Object.keys(agentTools)
        .filter((n) => n.startsWith('mcp__'))
        .sort()
    ).toEqual(names.sort())
  })

  it('offers read_tool_result when tools can bring large results', async () => {
    const { tools, instructions } = await buildToolsForSession(model, { webBrowsing: false, messages: [] })
    expect(Object.keys(tools)).toContain('read_tool_result')
    expect(instructions).toContain('Large tool results')
  })

  it('keeps everything otherwise', async () => {
    const { tools } = await buildToolsForSession(model, { webBrowsing: false, messages: [] })
    expect(Object.keys(tools).filter((n) => n.startsWith('mcp__'))).toHaveLength(5)
  })
})
