import { TOOL_RESULT_UI_KEY } from '@shared/tool-result-ui'
import type { Message } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'

const statuses = vi.hoisted(() => ({ byId: {} as Record<string, string> }))
vi.mock('@/adapters', () => ({
  createModelDependencies: async () => ({ storage: { getImage: async () => '' } }),
}))
vi.mock('@/platform', () => ({ default: { filesUndoStatus: async (id: string) => statuses.byId[id] ?? 'expired' } }))

const { findRevertedToolCalls } = await import('./message-utils')

const call = (id: string, undo: unknown): Message => ({
  id,
  role: 'assistant',
  contentParts: [
    {
      type: 'tool-call',
      state: 'result',
      toolCallId: id,
      toolName: 'run_script',
      args: {},
      result: { [TOOL_RESULT_UI_KEY]: { undo } },
    },
  ],
})

describe('findRevertedToolCalls', () => {
  it('finds a call whose single change was reverted', async () => {
    statuses.byId = { a: 'reverted', b: 'available' }
    const found = await findRevertedToolCalls([
      call('one', { id: 'a', file: 'x' }),
      call('two', { id: 'b', file: 'y' }),
    ])
    expect([...found]).toEqual(['one'])
  })

  it('a script with several changes counts as reverted only when all of them are', async () => {
    statuses.byId = { a: 'reverted', b: 'reverted', c: 'reverted', d: 'available' }
    const found = await findRevertedToolCalls([
      call('all', [
        { id: 'a', file: 'x' },
        { id: 'b', file: 'y' },
      ]),
      call('some', [
        { id: 'c', file: 'x' },
        { id: 'd', file: 'y' },
      ]),
    ])
    expect([...found]).toEqual(['all'])
  })
})
