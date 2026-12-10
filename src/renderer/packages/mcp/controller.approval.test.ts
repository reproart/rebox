import { describe, expect, it, vi } from 'vitest'

const requestToolApproval = vi.fn()
vi.mock('./approval', async (orig) => ({
  ...(await orig<typeof import('./approval')>()),
  requestToolApproval: (...a: unknown[]) => requestToolApproval(...a),
}))
vi.mock('./ipc-stdio-transport', () => ({ IPCStdioTransport: {} }))
vi.mock('@/stores/settingsStore', () => ({ settingsStore: { getState: () => ({ mcp: {} }) } }))
vi.mock('@ebay/nice-modal-react', () => ({ default: { show: vi.fn(), hide: vi.fn() } }))

const { mcpController, moveUndoToUi } = await import('./controller')

function register(execute: ReturnType<typeof vi.fn>, readOnly = false) {
  const instance = {
    readOnlyTools: new Set(readOnly ? ['write_file'] : []),
    getAvailableTools: () => ({ write_file: { description: 'Write', inputSchema: {}, execute } }),
  }
  mcpController.servers.clear()
  mcpController.servers.set('s1', {
    instance: instance as never,
    config: { id: 's1', name: 'files', enabled: true, transport: { type: 'stdio', command: 'x', args: [] } },
  })
}

describe('mcpController tool approval', () => {
  it('runs the tool only after approval', async () => {
    const execute = vi.fn().mockResolvedValue({ content: [{ type: 'text', text: 'ok' }] })
    register(execute)
    const tool = mcpController.getAvailableTools().mcp__files__write_file

    requestToolApproval.mockResolvedValueOnce('deny')
    const denied = await tool.execute?.({ path: 'a' }, { toolCallId: '1', messages: [] })
    expect(execute).not.toHaveBeenCalled()
    expect(denied).toMatchObject({ isError: true })

    requestToolApproval.mockResolvedValueOnce('allow')
    const allowed = await tool.execute?.({ path: 'a' }, { toolCallId: '2', messages: [] })
    expect(execute).toHaveBeenCalledTimes(1)
    expect(allowed).toMatchObject({ content: [{ text: 'ok' }] })
    expect(requestToolApproval).toHaveBeenLastCalledWith(
      expect.objectContaining({
        serverId: 's1',
        serverName: 'files',
        toolName: 'write_file',
        readOnly: false,
        args: { path: 'a' },
      })
    )
  })

  it('passes the read-only annotation to the approval policy', async () => {
    register(vi.fn().mockResolvedValue({}), true)
    requestToolApproval.mockResolvedValueOnce('allow')
    await mcpController.getAvailableTools().mcp__files__write_file.execute?.({}, { toolCallId: '3', messages: [] })
    expect(requestToolApproval).toHaveBeenLastCalledWith(expect.objectContaining({ readOnly: true }))
  })
})

describe('moveUndoToUi', () => {
  it('moves the undo info from _meta to the UI-only key, keeping other meta', () => {
    const undo = { id: 'u1', file: '/a/b.txt' }
    expect(moveUndoToUi({ content: [], _meta: { 'rebox/undo': undo, other: 1 } })).toEqual({
      content: [],
      _meta: { other: 1 },
      rebox_ui: { undo },
    })
    expect(moveUndoToUi({ content: [], _meta: { 'rebox/undo': undo } })).toEqual({ content: [], rebox_ui: { undo } })
    const plain = { content: [] }
    expect(moveUndoToUi(plain)).toBe(plain)
    expect(moveUndoToUi(undefined)).toBeUndefined()
  })
})

describe('mcpController limited to some servers (a copilot profile)', () => {
  function two() {
    const make = (tool: string) => ({
      readOnlyTools: new Set([tool]),
      getAvailableTools: () => ({ [tool]: { description: tool, inputSchema: {}, execute: vi.fn() } }),
    })
    mcpController.servers.clear()
    mcpController.servers.set('a', {
      instance: make('read') as never,
      config: { id: 'a', name: 'files', enabled: true, transport: { type: 'stdio', command: 'x', args: [] } },
    })
    mcpController.servers.set('b', {
      instance: make('run') as never,
      config: { id: 'b', name: 'shell', enabled: true, transport: { type: 'stdio', command: 'x', args: [] } },
    })
  }

  it('gives the tools of all servers without a limit, of the listed ones with it, of none for an empty list', () => {
    two()
    expect(Object.keys(mcpController.getAvailableTools()).sort()).toEqual(['mcp__files__read', 'mcp__shell__run'])
    expect(Object.keys(mcpController.getAvailableTools(['a']))).toEqual(['mcp__files__read'])
    expect(Object.keys(mcpController.getAvailableTools([]))).toEqual([])
  })

  it('can only narrow: a listed server that is not running adds nothing', () => {
    two()
    expect(Object.keys(mcpController.getAvailableTools(['a', 'not-running']))).toEqual(['mcp__files__read'])
  })

  it('limits the read-only names the same way', () => {
    two()
    expect([...mcpController.getReadOnlyToolNames(['b'])]).toEqual(['mcp__shell__run'])
  })
})
