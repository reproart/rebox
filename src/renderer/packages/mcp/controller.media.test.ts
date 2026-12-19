import { describe, expect, it, vi } from 'vitest'

vi.mock('./approval', async (orig) => ({
  ...(await orig<typeof import('./approval')>()),
  requestToolApproval: async () => 'allow',
}))
vi.mock('./ipc-stdio-transport', () => ({ IPCStdioTransport: {} }))
vi.mock('@/stores/settingsStore', () => ({ settingsStore: { getState: () => ({ mcp: {} }) } }))
vi.mock('@ebay/nice-modal-react', () => ({ default: { show: vi.fn(), hide: vi.fn() } }))

const { mcpController } = await import('./controller')

const picture = Buffer.alloc(100_000, 1).toString('base64')
const withPicture = {
  content: [
    { type: 'text', text: '3 rooms' },
    { type: 'image', data: picture, mimeType: 'image/png' },
  ],
}
const textOnly = { content: [{ type: 'text', text: '3 rooms' }] }

/** What the SDK's own conversion would have made of any result (the text parts as they are) */
const sdkOutput = vi.fn((o: { output: unknown }) => ({
  type: 'content' as const,
  value: (o.output as typeof textOnly).content,
}))

function tools(media?: 'media' | 'note') {
  mcpController.servers.clear()
  mcpController.servers.set('s1', {
    instance: {
      readOnlyTools: new Set(['plan']),
      getAvailableTools: () => ({
        plan: { description: 'Plan', inputSchema: {}, execute: async () => withPicture, toModelOutput: sdkOutput },
      }),
    } as never,
    config: { id: 's1', name: 'plans', enabled: true, transport: { type: 'stdio', command: 'x', args: [] } },
  })
  return mcpController.getAvailableTools(undefined, media ? { media } : undefined).mcp__plans__plan
}

const out = (t: ReturnType<typeof tools>, output: unknown) =>
  (t.toModelOutput as (o: { toolCallId: string; input: unknown; output: unknown }) => unknown)({
    toolCallId: '1',
    input: {},
    output,
  })

describe('a picture in the result of an MCP tool', () => {
  it('reaches a model by default as a short note, never as base64 text', () => {
    const result = out(tools(), withPicture) as { type: string; value: string }
    expect(result.type).toBe('text')
    expect(result.value).toContain('3 rooms')
    expect(result.value).toContain('image/png, 98 KB')
    expect(result.value.length).toBeLessThan(300)
    expect(JSON.stringify(result)).not.toContain(picture.slice(0, 500))
  })

  it('reaches a model that takes pictures in a tool result as the picture', () => {
    const result = out(tools('media'), withPicture) as {
      type: string
      value: { type: string; data?: string; mediaType?: string }[]
    }
    expect(result.type).toBe('content')
    expect(result.value.map((p) => p.type)).toEqual(['text', 'image-data'])
    expect(result.value[1]).toMatchObject({ data: picture, mediaType: 'image/png' })
  })

  it('leaves a result without media to the SDK as before', () => {
    sdkOutput.mockClear()
    expect(out(tools(), textOnly)).toEqual({ type: 'content', value: textOnly.content })
    expect(sdkOutput).toHaveBeenCalledTimes(1)
  })
})
