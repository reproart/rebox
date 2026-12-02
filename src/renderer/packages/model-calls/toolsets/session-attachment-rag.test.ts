import { describe, expect, it, vi } from 'vitest'

const query = vi.fn()
vi.mock('@/platform', () => ({
  default: {
    getSessionAttachmentRagController: () => ({
      getAttachments: async () => [{ id: 1, filename: 'notes.pdf', status: 'ready' }],
      query,
      readParents: vi.fn(),
    }),
  },
}))
vi.mock('@/packages/remote', () => ({ getSessionRagConfig: vi.fn() }))

const { getToolSet } = await import('./session-attachment-rag')

async function queryAttachment(input: { query: string; limit?: number }) {
  const { tools } = await getToolSet([1])
  const { execute } = tools.query_session_attachment
  if (!execute) {
    throw new Error('query_session_attachment has no execute')
  }
  return execute(input, {} as never)
}

describe('session attachment toolset', () => {
  it('asks nothing from Chatbox and queries without rerank', async () => {
    const remote = await import('@/packages/remote')
    query.mockResolvedValue([{ text: 'the budget is 12' }])

    const result = await queryAttachment({ query: 'budget', limit: 5 })

    expect(remote.getSessionRagConfig).not.toHaveBeenCalled()
    expect(query).toHaveBeenCalledWith({
      attachmentIds: [1],
      query: 'budget',
      plan: { recallTopK: 20, finalTopK: 5, rerank: { enabled: false } },
    })
    expect(result).toEqual([{ text: 'the budget is 12' }])
  })

  it('says so when the attachments do not cover the query', async () => {
    query.mockResolvedValue([])

    const result = await queryAttachment({ query: 'budget' })

    expect(result).toMatchObject({ results: [] })
  })
})
