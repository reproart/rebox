// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/Markdown', () => ({
  default: ({ children }: { children: string }) => <p>{children}</p>,
  BlockCodeCollapsedStateProvider: ({ children }: { children: unknown }) => <>{children}</>,
}))
vi.mock('@/components/chat/SelectionReply', () => ({ readMessageSelection: () => null }))
vi.mock('@/components/layout/WindowControls', () => ({ default: () => null }))
vi.mock('@/hooks/useNeedRoomForWinControls', () => ({
  default: () => ({ needRoomForMacWindowControls: false }),
}))
vi.mock('@/packages/books', async (original) => ({
  ...(await original<typeof import('@/packages/books')>()),
  books: { chapter: async () => ({ html: '<p>Body</p>', title: 'One' }), search: async () => [] },
}))

window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
  onchange: null,
})) as never
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never

const { BookReader } = await import('./BookReader')

const book = {
  id: 'b',
  path: '/b.epub',
  info: {
    title: 'Book',
    author: '',
    cover: '',
    chapters: [{ title: 'One', chars: 100 }],
    toc: [],
  },
} as unknown as Parameters<typeof BookReader>[0]['book']

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

describe('BookReader', () => {
  it('reports the place once, not again each time the page around it is drawn, and shows how far the reader is', async () => {
    const seen: number[] = []
    const view = () => (
      <MantineProvider>
        {/* a new function on every draw, as the page of books gives it */}
        <BookReader
          book={book}
          start={{ chapter: 0, at: 0 }}
          onPlace={(_, progress) => void seen.push(progress)}
          onClose={() => {}}
        />
      </MantineProvider>
    )
    const { rerender } = render(view())
    await wait(500)
    for (let i = 0; i < 5; i++) {
      rerender(view())
      await wait(500)
    }
    expect(seen).toHaveLength(1)
    expect(screen.getByTestId('book-progress').textContent).toContain('0%')

    const scroll = screen.getByTestId('book-scroll')
    Object.defineProperty(scroll, 'scrollHeight', { value: 1000 })
    Object.defineProperty(scroll, 'clientHeight', { value: 500 })
    scroll.scrollTop = 250
    fireEvent.scroll(scroll)
    await wait(500)
    expect(seen).toHaveLength(2)
    expect(screen.getByTestId('book-progress').textContent).toContain('50%')
  })
})
