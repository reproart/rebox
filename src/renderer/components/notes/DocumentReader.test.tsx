// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/Markdown', () => ({
  default: ({ children }: { children: string }) => <p>{children}</p>,
  BlockCodeCollapsedStateProvider: ({ children }: { children: unknown }) => <>{children}</>,
}))
vi.mock('@/components/layout/WindowControls', () => ({ default: () => null }))
vi.mock('@/hooks/useNeedRoomForWinControls', () => ({
  default: () => ({ needRoomForMacWindowControls: false }),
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

const { DocumentReader } = await import('./DocumentReader')

afterEach(cleanup)

function show(over: Partial<Parameters<typeof DocumentReader>[0]> = {}) {
  const calls = { close: vi.fn(), prev: vi.fn(), next: vi.fn() }
  render(
    <MantineProvider>
      <DocumentReader
        id="a.md"
        name="a"
        text="Body of the document"
        startAt={0}
        hasPrev
        hasNext
        onPrev={calls.prev}
        onNext={calls.next}
        onClose={calls.close}
        {...over}
      />
    </MantineProvider>
  )
  return calls
}

describe('DocumentReader', () => {
  it('shows the text and the name, and nothing else of the page', () => {
    show()
    expect(screen.getByText('Body of the document')).toBeTruthy()
    expect(screen.getByText('a')).toBeTruthy()
  })

  it('Esc and the exit button leave it', () => {
    const c = show()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(c.close).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('document-reader-exit'))
    expect(c.close).toHaveBeenCalledTimes(2)
    expect(c.close.mock.calls[0][0]).toBe(0)
  })

  it('the arrows turn to the document before and after, when there is one', () => {
    const c = show({ hasPrev: false })
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(c.prev).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(c.next).toHaveBeenCalledTimes(1)
  })

  it('says it is reading while the text comes', () => {
    show({ text: null })
    expect(screen.getByText('Reading the note…')).toBeTruthy()
  })
})
