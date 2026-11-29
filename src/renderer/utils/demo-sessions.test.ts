import type { Session } from '@shared/types'
import { describe, expect, it } from 'vitest'
import { defaultSessionsForEN, mermaidSessionEN } from '@/packages/initial_data'
import { findUntouchedDemoSessionIds, isUntouchedDemoSession } from './demo-sessions'

const clone = <T>(v: T): T => structuredClone(v)

describe('demo sessions cleanup', () => {
  const justChat = defaultSessionsForEN[0]
  const markdown = defaultSessionsForEN[1]

  it('treats an unchanged copy (even renamed or unstarred) as untouched', () => {
    const copy = { ...clone(markdown), name: 'Renamed', starred: false }
    expect(isUntouchedDemoSession(copy, markdown)).toBe(true)
  })

  it('keeps chats the user wrote in, edited or branched', () => {
    const withReply = clone(justChat)
    withReply.messages.push({
      id: 'user-msg',
      role: 'user',
      contentParts: [{ type: 'text', text: 'hi' }],
    } as Session['messages'][number])
    expect(isUntouchedDemoSession(withReply, justChat)).toBe(false)

    const editedPrompt = clone(justChat)
    editedPrompt.messages[0] = {
      ...editedPrompt.messages[0],
      contentParts: [{ type: 'text', text: 'You are a pirate.' }],
    }
    expect(isUntouchedDemoSession(editedPrompt, justChat)).toBe(false)

    const withThread = {
      ...clone(markdown),
      threads: [{ id: 't', name: 'old', messages: [], createdAt: 0 }],
    } as Session
    expect(isUntouchedDemoSession(withThread, markdown)).toBe(false)
  })

  it("finds only untouched demo sessions and ignores the user's own chats", () => {
    const used = clone(justChat)
    used.messages.push({
      id: 'u1',
      role: 'user',
      contentParts: [{ type: 'text', text: 'hello' }],
    } as Session['messages'][number])
    const own = { id: 'my-chat', name: 'HN Digest', type: 'chat', messages: [] } as unknown as Session
    expect(findUntouchedDemoSessionIds([used, clone(markdown), clone(mermaidSessionEN), own, null, undefined])).toEqual(
      [markdown.id, mermaidSessionEN.id]
    )
  })
})
