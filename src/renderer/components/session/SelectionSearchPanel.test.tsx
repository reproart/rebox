// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
const search = vi.fn()
const read = vi.fn()
const openLink = vi.fn()
vi.mock('@/packages/web-search', () => ({ webSearchExecutor: (...a: unknown[]) => search(...a) }))
vi.mock('@/packages/model-calls/toolsets/web-search', () => ({
  parseLinkTool: { execute: (...a: unknown[]) => read(...a) },
}))
vi.mock('@/platform', () => ({ default: { openLink: (...a: unknown[]) => openLink(...a), type: 'desktop' } }))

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

const { SelectionSearchPanel } = await import('./SelectionSearchPanel')
const { uiStore } = await import('@/stores/uiStore')

const hits = [
  { title: 'Modbus on Wikipedia', link: 'https://en.wikipedia.org/wiki/Modbus', snippet: 'Modbus is a protocol' },
  { title: 'Other', link: 'https://www.example.com/x', snippet: '' },
]

function open(query = 'modbus rtu') {
  render(
    <MantineProvider>
      <SelectionSearchPanel />
    </MantineProvider>
  )
  act(() => uiStore.getState().openSelectionSearch(query))
}

beforeEach(() => {
  search.mockReset().mockResolvedValue({ query: 'q', searchResults: hits })
  read.mockReset().mockResolvedValue({ title: 'Modbus', content: 'Line one.\n\n\n\nLine two.', truncated: true })
  openLink.mockReset()
  uiStore.setState({ selectionSearch: null, quote: '' })
})
afterEach(cleanup)

describe('SelectionSearchPanel', () => {
  it('is not there until a search is asked for, and then looks the selected words up', async () => {
    render(
      <MantineProvider>
        <SelectionSearchPanel />
      </MantineProvider>
    )
    expect(screen.queryByTestId('selection-search-panel')).toBeNull()
    act(() => uiStore.getState().openSelectionSearch('modbus rtu'))
    expect(await screen.findAllByTestId('selection-search-hit')).toHaveLength(2)
    expect(search.mock.calls[0][0]).toEqual({ query: 'modbus rtu' })
    expect((screen.getByLabelText('Search', { selector: 'input' }) as HTMLInputElement).value).toBe('modbus rtu')
    expect(screen.getByText('en.wikipedia.org')).toBeTruthy()
    expect(screen.getByText('example.com')).toBeTruthy()
  })

  it('"Add link" puts a Markdown link into the message', async () => {
    open()
    await screen.findAllByTestId('selection-search-hit')
    fireEvent.click(screen.getAllByText('Add link')[0])
    expect(uiStore.getState().quote).toBe('[Modbus on Wikipedia](https://en.wikipedia.org/wiki/Modbus)\n\n')
  })

  it('"Add text" reads the page and puts an excerpt, as a quote, into the message', async () => {
    open()
    await screen.findAllByTestId('selection-search-hit')
    fireEvent.click(screen.getAllByText('Add text')[0])
    await waitFor(() => expect(uiStore.getState().quote).not.toBe(''))
    expect(read.mock.calls[0][0]).toEqual({ url: 'https://en.wikipedia.org/wiki/Modbus', maxLength: 3000 })
    expect(uiStore.getState().quote).toBe(
      '[Modbus](https://en.wikipedia.org/wiki/Modbus)\n\n> Line one.\n>\n> Line two.\n> …\n\n'
    )
  })

  it('"Add text" takes the search snippet when only the menus of the site could be read', async () => {
    read.mockResolvedValue({
      title: 'Modbus',
      content:
        '- [About Us](https://x.y/a)\n- [Investors](https://x.y/b)\n- [Careers](https://x.y/c)\n- [Blog](https://x.y/d)',
      truncated: false,
    })
    open()
    await screen.findAllByTestId('selection-search-hit')
    fireEvent.click(screen.getAllByText('Add text')[0])
    await waitFor(() => expect(uiStore.getState().quote).not.toBe(''))
    expect(uiStore.getState().quote).toBe(
      '[Modbus](https://en.wikipedia.org/wiki/Modbus)\n\n> Modbus is a protocol\n\n'
    )
  })

  it('"Add text" leaves the menus of the site out of a page that has text', async () => {
    read.mockResolvedValue({
      title: 'Modbus',
      content: `${'The page tells about the protocol in a few real sentences. '.repeat(3)}\n\n- [About Us](https://x.y/a)\n- [Investors](https://x.y/b)\n- [Careers](https://x.y/c)`,
      truncated: false,
    })
    open()
    await screen.findAllByTestId('selection-search-hit')
    fireEvent.click(screen.getAllByText('Add text')[0])
    await waitFor(() => expect(uiStore.getState().quote).not.toBe(''))
    expect(uiStore.getState().quote).toContain('real sentences')
    expect(uiStore.getState().quote).not.toContain('About Us')
  })

  it('says why when the search fails, and opens the same search in the browser', async () => {
    search.mockRejectedValue(new Error('Web search failed: no key'))
    open('a b')
    expect((await screen.findByTestId('selection-search-error')).textContent).toContain('no key')
    fireEvent.click(screen.getByLabelText('Open this search in the browser'))
    expect(openLink).toHaveBeenCalledWith('https://duckduckgo.com/?q=a%20b')
  })

  it('a new selection starts a new search, and the cross closes the panel', async () => {
    open('first')
    await screen.findAllByTestId('selection-search-hit')
    act(() => uiStore.getState().openSelectionSearch('second'))
    await waitFor(() => expect(search).toHaveBeenCalledTimes(2))
    expect(search.mock.calls[1][0]).toEqual({ query: 'second' })
    fireEvent.click(screen.getByTestId('selection-search-close'))
    expect(screen.queryByTestId('selection-search-panel')).toBeNull()
  })
})
