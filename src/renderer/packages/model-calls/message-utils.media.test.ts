import type { Message } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'

const blobs: Record<string, string> = {
  'pic-1': `data:image/png;base64,${Buffer.alloc(100_000, 1).toString('base64')}`,
}
vi.mock('@/adapters', () => ({
  createModelDependencies: async () => ({ storage: { getImage: async (key: string) => blobs[key] ?? '' } }),
}))
vi.mock('@/platform', () => ({ default: {} }))

const { convertToModelMessages } = await import('./message-utils')

const stored = {
  content: [
    { type: 'text', text: 'Plan overview: 3 rooms' },
    { type: 'image', storageKey: 'pic-1', mimeType: 'image/png', bytes: 100_000 },
  ],
}

const chat = (): Message[] => [
  { id: 'u1', role: 'user', contentParts: [{ type: 'text', text: 'show the plan' }] },
  {
    id: 'a1',
    role: 'assistant',
    contentParts: [
      { type: 'tool-call', state: 'result', toolCallId: 'c1', toolName: 'mcp__plans__plan', args: {}, result: stored },
      { type: 'text', text: 'Three rooms.' },
    ],
  },
  { id: 'u2', role: 'user', contentParts: [{ type: 'text', text: 'and the walls?' }] },
]

const toolOutput = (messages: Awaited<ReturnType<typeof convertToModelMessages>>) =>
  (messages.find((m) => m.role === 'tool')?.content as { output: { type: string; value: unknown } }[])[0].output

describe('a saved tool result with a picture, in the history sent to the model', () => {
  it('goes as a note by default, a few hundred characters', async () => {
    const out = toolOutput(await convertToModelMessages(chat(), { modelSupportVision: true }))
    expect(out.type).toBe('text')
    expect(out.value).toContain('Plan overview: 3 rooms')
    expect(out.value).toContain('image/png')
    expect(String(out.value).length).toBeLessThan(300)
  })

  it('goes as the picture where the provider takes it, read from the storage', async () => {
    const out = toolOutput(await convertToModelMessages(chat(), { modelSupportVision: true, toolMedia: 'media' }))
    expect(out.type).toBe('content')
    const parts = out.value as { type: string; data?: string }[]
    expect(parts.map((p) => p.type)).toEqual(['text', 'image-data'])
    expect(parts[1].data?.length).toBeGreaterThan(100_000)
    expect(parts[1].data).not.toContain('data:image')
  })

  it('of an earlier turn is a note even for such a provider (only the newest results keep the picture)', async () => {
    const out = toolOutput(
      await convertToModelMessages(chat(), {
        modelSupportVision: true,
        toolMedia: 'media',
        toolResults: 'current-turn',
      })
    )
    expect(out.type).toBe('text')
  })

  it('a picture that is no longer in the storage becomes its note', async () => {
    const messages = chat()
    ;(messages[1].contentParts?.[0] as { result: unknown }).result = {
      content: [stored.content[0], { ...stored.content[1], storageKey: 'gone' }],
    }
    const out = toolOutput(await convertToModelMessages(messages, { modelSupportVision: true, toolMedia: 'media' }))
    expect((out.value as { type: string }[]).map((p) => p.type)).toEqual(['text', 'text'])
  })

  it('leaves the result of a tool without media as it was', async () => {
    const messages = chat()
    ;(messages[1].contentParts?.[0] as { result: unknown }).result = { content: [{ type: 'text', text: 'plain' }] }
    const out = toolOutput(await convertToModelMessages(messages, { modelSupportVision: true }))
    // as it went in its own turn (the MCP client's own form): the provider's cache holds only then
    expect(out).toEqual({ type: 'content', value: [{ type: 'text', text: 'plain' }] })
  })
})
