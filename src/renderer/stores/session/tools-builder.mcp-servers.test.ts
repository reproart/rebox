import type { ModelInterface } from '@shared/models/types'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/stores/settingActions', () => ({
  getExtensionSettings: () => ({ webSearch: { provider: 'bing' } }),
}))
const getAvailableTools = vi.fn((_servers?: string[]) => ({ mcp__files__read_file: { description: 'read' } }))
const getReadOnlyToolNames = vi.fn((_servers?: string[]) => new Set<string>())
vi.mock('@/packages/mcp/controller', () => ({
  mcpController: {
    getAvailableTools: (s?: string[]) => getAvailableTools(s),
    getReadOnlyToolNames: (s?: string[]) => getReadOnlyToolNames(s),
  },
}))

const { buildToolsForSession } = await import('./tools-builder')

const model = {
  name: 'mock',
  modelId: 'mock-model',
  isSupportVision: () => false,
  isSupportToolUse: () => true,
  isSupportSystemMessage: () => true,
} as unknown as ModelInterface

describe('buildToolsForSession and the tool servers of a copilot profile', () => {
  it('asks for all servers when the chat is not limited, and for the listed ones when it is', async () => {
    await buildToolsForSession(model, { webBrowsing: false, messages: [] })
    expect(getAvailableTools).toHaveBeenLastCalledWith(undefined)
    await buildToolsForSession(model, { webBrowsing: false, messages: [], mcpServers: ['files'] })
    expect(getAvailableTools).toHaveBeenLastCalledWith(['files'])
    await buildToolsForSession(model, { webBrowsing: false, messages: [], mcpServers: [], readOnlyTools: true })
    expect(getAvailableTools).toHaveBeenLastCalledWith([])
    expect(getReadOnlyToolNames).toHaveBeenLastCalledWith([])
  })
})
