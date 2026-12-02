import type { ModelInterface } from '@shared/models/types'
import type { Message } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import { getToolSet as getSessionAttachmentRagToolSet } from '@/packages/model-calls/toolsets/session-attachment-rag'
import { buildToolsForSession } from '@/stores/session/tools-builder'

const mockSettings = vi.hoisted(() => ({
  provider: 'bing',
}))

vi.mock('@/stores/settingActions', () => ({
  getExtensionSettings: () => ({
    webSearch: {
      provider: mockSettings.provider,
    },
  }),
}))

vi.mock('@/packages/model-calls/toolsets/session-attachment-rag', () => ({
  getToolSet: vi.fn(async (attachmentIds: number[]) => ({
    description: [
      `<session_attachment_rag ids="${attachmentIds.join(',')}">`,
      'Use retrieval tools.',
      '</session_attachment_rag>',
    ].join(''),
    tools: {
      query_session_attachment: {
        description: 'mock query tool',
      },
    },
  })),
}))

describe('buildToolsForSession session attachment RAG', () => {
  function makeModel(toolUseSupported = true): ModelInterface {
    return {
      name: 'mock',
      modelId: 'mock-model',
      isSupportVision: () => false,
      isSupportToolUse: () => toolUseSupported,
      isSupportSystemMessage: () => true,
      chat: vi.fn(),
      chatStream: vi.fn(),
      paint: vi.fn(),
    } as unknown as ModelInterface
  }

  it('should add session attachment RAG tools and system instructions for retrieval attachments', async () => {
    const messages: Message[] = [
      {
        id: 'm1',
        role: 'user',
        timestamp: Date.now(),
        contentParts: [{ type: 'text', text: 'What does the uploaded manual say?' }],
        files: [
          {
            id: 'f1',
            name: 'manual.md',
            fileType: 'text/markdown',
            ragMode: 'session-retrieval',
            sessionAttachmentId: 42,
            sessionAttachmentAvailability: 'allowed',
            sessionAttachmentIndexStatus: 'ready',
          },
        ],
      },
    ]

    const result = await buildToolsForSession(makeModel(true), {
      webBrowsing: false,
      messages,
    })

    expect(getSessionAttachmentRagToolSet).toHaveBeenCalledWith([42])
    expect(result.instructions).toContain('session_attachment_rag')
    expect(result.instructions).toContain('Use retrieval tools')
    expect(result.tools).toHaveProperty('query_session_attachment')
  })

  it('should not add session attachment RAG tools when the model cannot use tools', async () => {
    const messages: Message[] = [
      {
        id: 'm1',
        role: 'user',
        timestamp: Date.now(),
        contentParts: [{ type: 'text', text: 'What does the uploaded manual say?' }],
        files: [
          {
            id: 'f1',
            name: 'manual.md',
            fileType: 'text/markdown',
            ragMode: 'session-retrieval',
            sessionAttachmentId: 42,
            sessionAttachmentAvailability: 'allowed',
            sessionAttachmentIndexStatus: 'ready',
          },
        ],
      },
    ]

    const result = await buildToolsForSession(makeModel(false), {
      webBrowsing: false,
      messages,
    })

    expect(result.instructions).not.toContain('session_attachment_rag')
    expect(result.tools).not.toHaveProperty('query_session_attachment')
  })
})

describe('buildToolsForSession web search tools', () => {
  function makeModel(toolUseSupported = true): ModelInterface {
    return {
      name: 'mock',
      modelId: 'mock-model',
      isSupportVision: () => false,
      isSupportToolUse: () => toolUseSupported,
      isSupportSystemMessage: () => true,
      chat: vi.fn(),
      chatStream: vi.fn(),
      paint: vi.fn(),
    } as unknown as ModelInterface
  }

  it('should not mention parse_link when the selected search provider does not expose it', async () => {
    mockSettings.provider = 'bing'

    const result = await buildToolsForSession(makeModel(true), {
      webBrowsing: true,
      messages: [],
    })

    expect(result.tools).toHaveProperty('web_search')
    expect(result.tools).not.toHaveProperty('parse_link')
    expect(result.instructions).toContain('web_search')
    expect(result.instructions).not.toContain('parse_link')
  })

  it('should mention parse_link only when the selected search provider exposes it', async () => {
    mockSettings.provider = 'build-in'

    const result = await buildToolsForSession(makeModel(true), {
      webBrowsing: true,
      messages: [],
    })

    expect(result.tools).toHaveProperty('web_search')
    expect(result.tools).toHaveProperty('parse_link')
    expect(result.instructions).toContain('web_search')
    expect(result.instructions).toContain('parse_link')
  })
})
