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
    mockSettings.provider = 'tavily'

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

describe('buildToolsForSession chat memory', () => {
  const model = {
    name: 'mock',
    modelId: 'mock-model',
    isSupportVision: () => false,
    isSupportToolUse: () => true,
    isSupportSystemMessage: () => true,
    chat: vi.fn(),
    chatStream: vi.fn(),
    paint: vi.fn(),
  } as unknown as ModelInterface
  const m = (id: string, role: Message['role'], text: string): Message => ({
    id,
    role,
    contentParts: [{ type: 'text', text }],
  })
  const all = [m('a', 'user', 'old question'), m('b', 'assistant', 'old answer'), m('c', 'user', 'new question')]
  const inContext = [all[2]]
  const names = (tools: object) => Object.keys(tools).filter((n) => /chat/.test(n))

  it('gives the tools for the part of this chat the context limit cut off, with no compaction', async () => {
    const { tools, instructions } = await buildToolsForSession(model, {
      webBrowsing: false,
      messages: inContext,
      history: { messages: all, contextMessages: inContext, sessionId: 'now' },
      chatMemory: 'chat',
    })
    expect(names(tools).sort()).toEqual(['read_chat_history', 'search_chat_history'])
    expect(instructions).toContain('Earlier conversation')
    expect(instructions).not.toContain('Other conversations')
  })

  it('gives only the tools for other chats when the model sees the whole chat', async () => {
    const { tools } = await buildToolsForSession(model, {
      webBrowsing: false,
      messages: all,
      history: { messages: all, contextMessages: all, sessionId: 'now' },
      chatMemory: 'all',
    })
    expect(names(tools).sort()).toEqual(['read_other_chat', 'search_other_chats'])
  })

  it('adds the tools for other chats when the user allows all chats', async () => {
    const { tools, instructions } = await buildToolsForSession(model, {
      webBrowsing: false,
      messages: inContext,
      history: { messages: all, contextMessages: inContext, sessionId: 'now' },
      chatMemory: 'all',
    })
    expect(names(tools).sort()).toEqual([
      'read_chat_history',
      'read_other_chat',
      'search_chat_history',
      'search_other_chats',
    ])
    expect(instructions).toContain('Other conversations')
  })

  it('gives nothing when the user turned it off, or the model cannot use tools', async () => {
    const off = await buildToolsForSession(model, {
      webBrowsing: false,
      messages: inContext,
      history: { messages: all, contextMessages: inContext, sessionId: 'now' },
      chatMemory: 'off',
    })
    expect(names(off.tools)).toEqual([])
    const noTools = await buildToolsForSession(
      { ...model, isSupportToolUse: () => false } as unknown as ModelInterface,
      {
        webBrowsing: false,
        messages: inContext,
        history: { messages: all, contextMessages: inContext, sessionId: 'now' },
        chatMemory: 'all',
      }
    )
    expect(names(noTools.tools)).toEqual([])
  })

  it('still reads the compacted part by the old rule when no context is given', async () => {
    const list = [all[0], all[1], m('sum', 'assistant', 'summary'), all[2]]
    const { tools } = await buildToolsForSession(model, {
      webBrowsing: false,
      messages: inContext,
      history: {
        messages: list.map((x) => (x.id === 'sum' ? { ...x, isSummary: true } : x)),
        compactionPoints: [{ summaryMessageId: 'sum', boundaryMessageId: 'b', createdAt: 1 }],
      },
    })
    expect(names(tools).sort()).toEqual(['read_chat_history', 'search_chat_history'])
  })
})

describe('buildToolsForSession without tools that bring in data', () => {
  it('does not offer read_tool_result or its instructions to a chat with nothing but its own helpers', async () => {
    const model = {
      name: 'mock',
      modelId: 'mock-model',
      isSupportVision: () => false,
      isSupportToolUse: () => true,
      isSupportSystemMessage: () => true,
      chat: vi.fn(),
      chatStream: vi.fn(),
      paint: vi.fn(),
    } as unknown as ModelInterface
    const { tools, instructions } = await buildToolsForSession(model, { webBrowsing: false, messages: [] })
    expect(Object.keys(tools)).not.toContain('read_tool_result')
    expect(instructions).not.toContain('Large tool results')
  })

  it('lets the model say that web search is needed only while the search is off and someone can switch it on', async () => {
    const model = {
      name: 'mock',
      modelId: 'mock-model',
      isSupportVision: () => false,
      isSupportToolUse: () => true,
      isSupportSystemMessage: () => true,
    } as unknown as ModelInterface
    const names = async (options: { webBrowsing: boolean; offerWebSearch?: boolean }) => {
      const { tools, agentTools } = await buildToolsForSession(model, { ...options, messages: [] })
      expect(Object.keys(agentTools)).not.toContain('need_web_search')
      return Object.keys(tools)
    }
    const off = await names({ webBrowsing: false, offerWebSearch: true })
    expect(off).toContain('need_web_search')
    // it brings in no outside text, so it does not bring the rules about sources or read_tool_result either
    expect(off).not.toContain('read_tool_result')
    expect(await names({ webBrowsing: true, offerWebSearch: true })).not.toContain('need_web_search')
    expect(await names({ webBrowsing: false })).not.toContain('need_web_search')
  })

  it('offers it when the chat holds a long result of a tool that is off now: the note about it names the tool', async () => {
    const model = {
      name: 'mock',
      modelId: 'mock-model',
      isSupportVision: () => false,
      isSupportToolUse: () => true,
      isSupportSystemMessage: () => true,
    } as unknown as ModelInterface
    const messages: Message[] = [
      { id: 'u', role: 'user', contentParts: [{ type: 'text', text: 'read it' }] },
      {
        id: 'a',
        role: 'assistant',
        contentParts: [
          {
            type: 'tool-call',
            state: 'result',
            toolCallId: 'tc',
            toolName: 'mcp__files__read_file',
            args: {},
            result: 'x'.repeat(5000),
          },
          { type: 'text', text: 'done' },
        ],
      },
    ]
    const { tools } = await buildToolsForSession(model, { webBrowsing: false, messages })
    expect(Object.keys(tools)).toContain('read_tool_result')
  })
})
