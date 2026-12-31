import { DRAW_PICTURE_TOOL } from '@shared/pictures'
import { TOOL_RESULT_UI_KEY } from '@shared/tool-result-ui'
import type { Message, SessionThread } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/storage', () => ({
  default: { getBlob: async (key: string) => (key === 'k' ? 'data:image/png;base64,AAAA' : null) },
}))
vi.mock('@/components/Markdown', () => ({ default: ({ children }: { children: string }) => children }))

import { formatChatAsHtml, formatChatAsMarkdown } from './format-chat'

const answer = {
  id: 'm',
  role: 'assistant',
  contentParts: [
    {
      type: 'tool-call',
      state: 'result',
      toolCallId: 'c',
      toolName: DRAW_PICTURE_TOOL,
      args: { prompt: 'a red fox' },
      result: {
        content: [{ type: 'image', storageKey: 'k', mimeType: 'image/png', bytes: 3 }],
        [TOOL_RESULT_UI_KEY]: { picture: { id: 'p1', prompt: 'a red fox', model: 'M' } },
      },
    },
  ],
} as unknown as Message
const threads = [{ id: 't', name: 'T', messages: [answer], createdAt: 0 }] as unknown as SessionThread[]

describe('a drawn picture in an exported chat', () => {
  it('is a picture in HTML', async () => {
    const html = await formatChatAsHtml('Chat', threads)
    expect(html).toContain('<img src="data:image/png;base64,AAAA"')
    expect(html).not.toContain('storageKey')
  })
  it('is what was asked for in Markdown', () => {
    const text = formatChatAsMarkdown('Chat', threads)
    expect(text).toContain('[p1: a red fox]')
    expect(text).not.toContain('storageKey')
  })
})
