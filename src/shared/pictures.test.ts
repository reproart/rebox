import { describe, expect, it } from 'vitest'
import { attachedPicture, DRAW_PICTURE_TOOL, drawnPictures, nextPictureId } from './pictures'
import { TOOL_RESULT_UI_KEY } from './tool-result-ui'
import type { Message } from './types'

const drawn = (id: string, storageKey: string) => ({
  type: 'tool-call' as const,
  state: 'result' as const,
  toolCallId: id,
  toolName: DRAW_PICTURE_TOOL,
  args: {},
  result: {
    content: [{ type: 'image', storageKey, mimeType: 'image/png', bytes: 1 }],
    [TOOL_RESULT_UI_KEY]: { picture: { id, prompt: 'a fox', model: 'M' } },
  },
})
const failed = { ...drawn('x', 'x'), result: { isError: true, content: [{ type: 'text', text: 'no' }] } }
const message = (role: 'user' | 'assistant', ...contentParts: unknown[]) =>
  ({ id: 'm', role, contentParts }) as unknown as Message

describe('the pictures of a chat', () => {
  it('are found with their names, without the ones that failed', () => {
    const list = drawnPictures([message('assistant', drawn('p1', 'a'), failed), message('assistant', drawn('p3', 'b'))])
    expect(list).toEqual([
      { id: 'p1', storageKey: 'a' },
      { id: 'p3', storageKey: 'b' },
    ])
    expect(nextPictureId(list)).toBe('p4')
    expect(nextPictureId([])).toBe('p1')
  })
  it('have the last one the user attached', () => {
    const image = (storageKey: string) => ({ type: 'image', storageKey })
    expect(
      attachedPicture([
        message('user', image('1'), image('2')),
        message('user', { type: 'text', text: 'and?' }),
        message('assistant', image('3')),
      ])
    ).toBe('2')
    expect(attachedPicture([message('assistant', image('3'))])).toBeUndefined()
  })
})
