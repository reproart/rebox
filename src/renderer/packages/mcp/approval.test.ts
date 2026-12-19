import { beforeEach, describe, expect, it, vi } from 'vitest'

const show = vi.fn()
const hide = vi.fn()
vi.mock('@ebay/nice-modal-react', () => ({
  default: { show: (...a: unknown[]) => show(...a), hide: (...a: unknown[]) => hide(...a) },
}))

type McpState = {
  allowedTools?: Record<string, string[]>
  autoApproveReadOnly?: boolean
  servers?: { id: string }[]
  trustedServers?: string[]
  autoApproveAll?: boolean
}
const state: { mcp: McpState } = { mcp: {} }
vi.mock('@/stores/settingsStore', () => ({
  settingsStore: {
    getState: () => ({
      mcp: state.mcp,
      setSettings: (fn: (draft: { mcp: McpState }) => void) => fn(state),
    }),
  },
}))

const {
  formatToolArgs,
  getPolicyDecision,
  requestToolApproval,
  revokeAllowedTool,
  toolDeniedResult,
  trustServer,
  untrustServer,
} = await import('./approval')

const base = { serverId: 's1', serverName: 'files', toolName: 'write_file', args: { path: '/tmp/a' }, readOnly: false }

describe('getPolicyDecision', () => {
  it('allows always-allowed tools and read-only tools by default', () => {
    expect(getPolicyDecision({ allowedTools: { s1: ['write_file'] } }, base)).toBe('allow')
    expect(getPolicyDecision({}, { ...base, readOnly: true })).toBe('allow')
    expect(getPolicyDecision({ autoApproveReadOnly: false }, { ...base, readOnly: true })).toBeNull()
    expect(getPolicyDecision({ allowedTools: { other: ['write_file'] } }, base)).toBeNull()
  })
})

describe('trusted servers', () => {
  const own = { servers: [{ id: 's1' }] }

  it('a trusted server of your own runs all its tools without asking, the others still ask', () => {
    expect(getPolicyDecision({ ...own, trustedServers: ['s1'] }, base)).toBe('allow')
    expect(getPolicyDecision({ ...own, trustedServers: ['s1'] }, { ...base, serverId: 's2' })).toBeNull()
    expect(getPolicyDecision({ ...own, trustedServers: ['s2'] }, base)).toBeNull()
  })

  it('"all servers" covers every server of your own, and no built-in one', () => {
    expect(getPolicyDecision({ ...own, autoApproveAll: true }, base)).toBe('allow')
    expect(getPolicyDecision({ ...own, autoApproveAll: true }, { ...base, serverId: 'files' })).toBeNull()
    expect(
      getPolicyDecision({ ...own, autoApproveAll: true, trustedServers: ['files'] }, { ...base, serverId: 'files' })
    ).toBeNull()
    expect(getPolicyDecision({ autoApproveAll: true }, base)).toBeNull() // no server of that id among yours
  })
})

describe('requestToolApproval', () => {
  beforeEach(() => {
    state.mcp = {}
    show.mockReset()
    hide.mockReset()
  })

  it('does not ask when the policy allows', async () => {
    state.mcp = { allowedTools: { s1: ['write_file'] } }
    await expect(requestToolApproval(base)).resolves.toBe('allow')
    expect(show).not.toHaveBeenCalled()
  })

  it('asks and maps the choices', async () => {
    show.mockResolvedValueOnce('deny')
    await expect(requestToolApproval(base)).resolves.toBe('deny')
    show.mockResolvedValueOnce('allow-once')
    await expect(requestToolApproval(base)).resolves.toBe('allow')
    expect(state.mcp.allowedTools).toBeUndefined()
    show.mockResolvedValueOnce(undefined) // dialog dismissed
    await expect(requestToolApproval(base)).resolves.toBe('deny')
    expect(show).toHaveBeenCalledWith(
      'mcp-tool-approval',
      expect.objectContaining({ serverName: 'files', toolName: 'write_file' })
    )
  })

  it('"always allow" persists and skips later dialogs; revoke removes it', async () => {
    show.mockResolvedValueOnce('allow-always')
    await expect(requestToolApproval(base)).resolves.toBe('allow')
    expect(state.mcp.allowedTools).toEqual({ s1: ['write_file'] })
    await expect(requestToolApproval(base)).resolves.toBe('allow')
    expect(show).toHaveBeenCalledTimes(1)
    revokeAllowedTool('s1', 'write_file')
    expect(state.mcp.allowedTools).toEqual({})
  })

  it('"allow all tools of this server" trusts the server, offered only for your own servers', async () => {
    state.mcp = { servers: [{ id: 's1' }] }
    show.mockResolvedValueOnce('allow-server')
    await expect(requestToolApproval(base)).resolves.toBe('allow')
    expect(show).toHaveBeenCalledWith('mcp-tool-approval', expect.objectContaining({ canTrustServer: true }))
    expect(state.mcp.trustedServers).toEqual(['s1'])
    // another tool of the same server does not ask any more
    await expect(requestToolApproval({ ...base, toolName: 'delete_file' })).resolves.toBe('allow')
    expect(show).toHaveBeenCalledTimes(1)
    untrustServer('s1')
    expect(state.mcp.trustedServers).toEqual([])
    // a built-in server is not offered it, and the choice does nothing there
    show.mockResolvedValueOnce('allow-server')
    await expect(requestToolApproval({ ...base, serverId: 'files' })).resolves.toBe('allow')
    expect(show).toHaveBeenLastCalledWith('mcp-tool-approval', expect.objectContaining({ canTrustServer: false }))
    expect(state.mcp.trustedServers).toEqual([])
    trustServer('files')
    expect(state.mcp.trustedServers).toEqual([])
  })

  it('a request without "always allow" asks every time, whatever was allowed before, and remembers nothing', async () => {
    state.mcp = { allowedTools: { s1: ['write_file'] } }
    show.mockResolvedValueOnce('allow-always')
    await expect(requestToolApproval({ ...base, noAlways: true })).resolves.toBe('allow')
    expect(show).toHaveBeenCalledWith('mcp-tool-approval', expect.objectContaining({ noAlways: true }))
    expect(state.mcp.allowedTools).toEqual({ s1: ['write_file'] })
    show.mockResolvedValueOnce('allow-once')
    await expect(requestToolApproval({ ...base, toolName: 'make_task', noAlways: true })).resolves.toBe('allow')
    expect(state.mcp.allowedTools).toEqual({ s1: ['write_file'] })
    expect(show).toHaveBeenCalledTimes(2)
  })

  it('asks about parallel calls one at a time', async () => {
    let resolveFirst: (v: string) => void = () => {}
    show
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolveFirst = r
          })
      )
      .mockResolvedValueOnce('deny')
    const first = requestToolApproval(base)
    const second = requestToolApproval({ ...base, toolName: 'delete_file' })
    await new Promise((r) => setTimeout(r, 0))
    expect(show).toHaveBeenCalledTimes(1)
    resolveFirst('allow-once')
    await expect(first).resolves.toBe('allow')
    await expect(second).resolves.toBe('deny')
    expect(show).toHaveBeenCalledTimes(2)
  })

  it('denies and closes the dialog when the generation is aborted', async () => {
    show.mockImplementationOnce(() => new Promise(() => {}))
    const controller = new AbortController()
    const pending = requestToolApproval({ ...base, abortSignal: controller.signal })
    await new Promise((r) => setTimeout(r, 0))
    controller.abort()
    await expect(pending).resolves.toBe('deny')
    expect(hide).toHaveBeenCalledWith('mcp-tool-approval')
  })

  it('denied result tells the model not to retry', () => {
    expect(toolDeniedResult()).toMatchObject({ isError: true, content: [{ type: 'text' }] })
  })
})

describe('formatToolArgs', () => {
  it('shows text arguments as they are, other values as JSON', () => {
    const code = 'const s = readFile("a.csv")\nconsole.log(s.split("\\n").length)'
    expect(formatToolArgs({ code })).toBe(`code:\n${code}`)
    expect(formatToolArgs({ path: 'notes/a.md', edits: [{ old_text: 'a\nb', new_text: 'c' }] })).toBe(
      'path: notes/a.md\n\nedits: [\n  {\n    "old_text": "a\nb",\n    "new_text": "c"\n  }\n]'
    )
    expect(formatToolArgs({})).toBe('')
  })

  it('cuts very long arguments', () => {
    expect(formatToolArgs({ content: 'x'.repeat(10_000) }).length).toBeLessThan(4100)
  })
})
