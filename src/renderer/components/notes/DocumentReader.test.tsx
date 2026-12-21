// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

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

// jsdom does not measure text
Range.prototype.getBoundingClientRect ??= () => new DOMRect(0, 0, 0, 0)

const { DocumentReader } = await import('./DocumentReader')
const { uiStore } = await import('@/stores/uiStore')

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

  it('the contents list the headings, and are closed to begin with', () => {
    const c = show({ text: '# One\n\ntext\n\n## Two\n\n```\n# not\n```' })
    expect(screen.queryByTestId('document-reader-contents')).toBeNull()
    fireEvent.click(screen.getByLabelText('Contents'))
    const nav = screen.getByTestId('document-reader-contents')
    expect(nav.textContent).toContain('One')
    expect(nav.textContent).toContain('Two')
    expect(nav.textContent).not.toContain('not')
    // Esc closes the contents first, the reader only the second time
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('document-reader-contents')).toBeNull()
    expect(c.close).toHaveBeenCalledTimes(0)
  })

  it('the contents shut once a heading is chosen', () => {
    show({ text: '# One\n\ntext\n\n## Two\n\nmore' })
    fireEvent.click(screen.getByLabelText('Contents'))
    fireEvent.click(screen.getByText('Two', { selector: 'button' }))
    expect(screen.queryByTestId('document-reader-contents')).toBeNull()
  })

  it('the contents are not offered for a text without headings', () => {
    show({ text: 'plain' })
    expect((screen.getByLabelText('Contents') as HTMLButtonElement).disabled).toBe(true)
  })

  it('Ctrl+F opens the search, which counts the places, and Esc closes it before the reader', () => {
    const c = show({ text: 'Modbus here, modbus there' })
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true, metaKey: true })
    const field = () => screen.getByTestId('document-reader-search').querySelector('input') as HTMLInputElement
    const input = field()
    fireEvent.change(input, { target: { value: 'MODBUS' } })
    expect(screen.getByTestId('document-reader-count').textContent).toBe('1 / 2')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByTestId('document-reader-count').textContent).toBe('2 / 2')
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(screen.getByTestId('document-reader-count').textContent).toBe('1 / 2')
    fireEvent.change(input, { target: { value: 'zzz' } })
    expect(screen.getByTestId('document-reader-count').textContent).toBe('No matches')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByTestId('document-reader-search')).toBeNull()
    expect(c.close).not.toHaveBeenCalled()
    // the arrows move the cursor in the field, they do not turn the document
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true, metaKey: true })
    fireEvent.keyDown(field(), { key: 'ArrowRight' })
    expect(c.next).not.toHaveBeenCalled()
  })

  it('the type follows the window until a size button is used; then it goes by steps, until it is put back', () => {
    uiStore.setState({ readerFontSize: null })
    show()
    expect(screen.getByTestId('document-reader-text').style.fontSize).toContain('clamp(')
    expect(screen.queryByTestId('document-reader-auto')).toBeNull()
    // jsdom draws nothing, so a step starts at the size of the start (17)
    fireEvent.click(screen.getByLabelText(/Larger text/))
    expect(uiStore.getState().readerFontSize).toBe(18)
    expect(screen.getByTestId('document-reader-text').style.fontSize).toBe('18px')
    fireEvent.click(screen.getByLabelText(/Smaller text/))
    fireEvent.click(screen.getByLabelText(/Smaller text/))
    expect(uiStore.getState().readerFontSize).toBe(16)
    fireEvent.keyDown(window, { key: '0', ctrlKey: true, metaKey: true })
    expect(uiStore.getState().readerFontSize).toBeNull()
    fireEvent.click(screen.getByLabelText(/Larger text/))
    fireEvent.click(screen.getByTestId('document-reader-auto'))
    expect(uiStore.getState().readerFontSize).toBeNull()
  })

  it('the width goes from a column to the whole window and back, and is kept', () => {
    uiStore.setState({ readerWidthFull: false })
    show()
    expect(screen.getByTestId('document-reader-text').getAttribute('data-width')).toBe('column')
    expect(screen.getByTestId('document-reader-text').style.maxWidth).toBe('43.5em')
    fireEvent.click(screen.getByLabelText('Full width of the window'))
    expect(uiStore.getState().readerWidthFull).toBe(true)
    expect(screen.getByTestId('document-reader-text').getAttribute('data-width')).toBe('full')
    expect(screen.getByTestId('document-reader-text').style.maxWidth).toBe('none')
    fireEvent.click(screen.getByLabelText('Column of a comfortable width'))
    expect(uiStore.getState().readerWidthFull).toBe(false)
  })
})
