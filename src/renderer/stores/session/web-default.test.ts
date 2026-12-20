// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { defaultWebBrowsing } from './utils'

describe('defaultWebBrowsing: web search of a chat nobody switched', () => {
  it('follows what the user chose for new chats, whatever the provider', () => {
    expect(defaultWebBrowsing(true, 'openai')).toBe(true)
    expect(defaultWebBrowsing(false, 'openai')).toBe(false)
    expect(defaultWebBrowsing(false, 'chatbox-ai')).toBe(false)
    expect(defaultWebBrowsing(true, undefined)).toBe(true)
  })

  it('with no choice: on for ChatboxAI, off for the others', () => {
    expect(defaultWebBrowsing(undefined, 'chatbox-ai')).toBe(true)
    expect(defaultWebBrowsing(undefined, 'openai')).toBe(false)
    expect(defaultWebBrowsing(undefined, undefined)).toBe(false)
  })
})
