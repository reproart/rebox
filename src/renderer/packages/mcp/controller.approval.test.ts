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
