// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import type { Session } from '@shared/types'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, v?: Record<string, unknown>) => k.replace(/\{\{(\w+)\}\}/g, (_, n) => String(v?.[n])),
  }),
}))
const scrollToMessage = vi.fn(async (_chat: string, _id: string) => true)
vi.mock('@/stores/scrollActions', () => ({ scrollToMessage: (chat: string, id: string) => scrollToMessage(chat, id) }))
vi.mock('@/stores/sessionHelpers', () => ({ getAllMessageList: (s: Session) => s.messages }))
vi.mock('@/packages/search', () => ({
  visibleText: (m: { contentParts: { text: string }[] }) => m.contentParts.map((p) => p.text).join('\n'),
}))
const focusMessageInput = vi.fn()
vi.mock('@/hooks/dom', () => ({ focusMessageInput: () => focusMessageInput() }))
const closeChatFind = vi.fn()
const ui = {
  chatFind: null as { sessionId: string; query: string; at?: string; nonce: number } | null,
  widthFull: false,
  closeChatFind,
  messageListElement: { current: null },
}
vi.mock('@/stores/uiStore', () => ({
  useUIStore: (pick: (s: typeof ui) => unknown) => pick(ui),
  uiStore: { getState: () => ui },
}))

const { ChatFindBar } = await import('./ChatFindBar')

const message = (id: string, text: string, role = 'user') => ({ id, role, contentParts: [{ type: 'text', text }] })
const session = {
  id: 'c',
  name: 'Bath',
  messages: [
    message('s', 'You know all about tiles.', 'system'),
    message('1', 'Which tile?'),
    message('2', 'White tiles, not black tiles. [shop](https://tiles.example)'),
    message('3', 'And the grout?'),
  ],
} as unknown as Session

const show = () =>
  render(
    <MantineProvider>
      <ChatFindBar session={session} />
    </MantineProvider>
  )
const count = () => screen.getByTestId('chat-find-count').textContent
const press = async (key: string, more = {}) => {
  await act(async () => {
    fireEvent.keyDown(screen.getByRole('textbox'), { key, ...more })
  })
}

beforeEach(() => {
  scrollToMessage.mockClear()
  closeChatFind.mockClear()
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia
})
afterEach(cleanup)

describe('finding in the open chat', () => {
  it('is there only for the chat it was opened in', () => {
    ui.chatFind = { sessionId: 'other', query: 'tile', nonce: 1 }
    show()
    expect(screen.queryByTestId('chat-find')).toBeNull()
  })

  it('counts what the reader sees, and steps round', async () => {
    ui.chatFind = { sessionId: 'c', query: 'tile', nonce: 1 }
    show()
    // not the system prompt, not the address of the link
    expect(count()).toBe('1 of 3')
    await press('Enter')
    await press('Enter')
    expect(count()).toBe('3 of 3')
    await press('Enter')
    expect(count()).toBe('1 of 3')
    await press('Enter', { shiftKey: true })
    expect(count()).toBe('3 of 3')
  })

  it('begins at the message a result led to', () => {
    ui.chatFind = { sessionId: 'c', query: 'tile', at: '2', nonce: 1 }
    show()
    expect(count()).toBe('2 of 3')
    expect(scrollToMessage).toHaveBeenCalledWith('c', '2')
  })

  it('says when there is nothing, and Esc closes it', async () => {
    ui.chatFind = { sessionId: 'c', query: '', nonce: 1 }
    show()
    expect(count()).toBe('')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'marble' } })
    expect(count()).toBe('Nothing found')
    await press('Escape')
    expect(closeChatFind).toHaveBeenCalled()
    expect(focusMessageInput).toHaveBeenCalled()
  })
})
