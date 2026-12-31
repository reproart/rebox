// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useMessageInput } from './useMessageInput'

const KEY = 'new-chat'
const field = () => renderHook(() => useMessageInput('', { isNewSession: true }))

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
})
afterEach(() => vi.useRealTimers())

describe('the draft of a message', () => {
  it('is saved a moment after the typing, and is there the next time', () => {
    const { result, unmount } = field()
    act(() => result.current.setMessageInput('hello'))
    expect(localStorage.getItem(KEY)).toBeNull()
    act(() => vi.advanceTimersByTime(400))
    expect(localStorage.getItem(KEY)).toBe('hello')
    unmount()
    expect(field().result.current.messageInput).toBe('hello')
  })

  it('does not come back after a message sent right after its last letter', () => {
    const { result, unmount } = field()
    act(() => result.current.setMessageInput('hello'))
    act(() => result.current.settleDraft())
    // the page of the new chat removes it and opens the chat
    localStorage.removeItem(KEY)
    unmount()
    act(() => vi.advanceTimersByTime(1000))
    expect(localStorage.getItem(KEY)).toBeNull()
  })
})
