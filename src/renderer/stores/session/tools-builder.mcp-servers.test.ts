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

describe('buildToolsForSession and the skills of a copilot', () => {
  const skills = [{ name: 'Report style', description: 'how to format a report', content: 'Headings first.' }]

  it('offers the list and load_skill when the chat has skills, and nothing when it has none', async () => {
    const without = await buildToolsForSession(model, { webBrowsing: false, messages: [] })
    expect(Object.keys(without.tools)).not.toContain('load_skill')
    expect(without.instructions).not.toContain('Skills')
    const withSkills = await buildToolsForSession(model, { webBrowsing: false, messages: [], skills })
    expect(Object.keys(withSkills.tools)).toContain('load_skill')
    expect(withSkills.instructions).toContain('- Report style: how to format a report')
    expect(withSkills.instructions).not.toContain('Headings first')
  })
})

describe('buildToolsForSession and the notes', () => {
  it('offers the notes tools only when the user allowed it (the caller passes how to read them)', async () => {
    const off = await buildToolsForSession(model, { webBrowsing: false, messages: [] })
    expect(Object.keys(off.tools)).not.toContain('search_notes')
    const on = await buildToolsForSession(model, { webBrowsing: false, messages: [], notes: () => [] })
    expect(Object.keys(on.tools)).toEqual(expect.arrayContaining(['search_notes', 'read_note']))
    expect(on.instructions).toContain("The user's notes")
  })
})
