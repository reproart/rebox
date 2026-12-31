// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SearchResult } from '@/hooks/useSearch'
import type { FoundItem } from '@/packages/search'

const calls: unknown[][] = []
const note =
  (name: string) =>
  (...args: unknown[]) => {
    calls.push([name, ...args])
  }
let params: { sessionId?: string } = {}
let result: SearchResult
const asked = vi.fn()
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }),
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => note('navigate'), useParams: () => params }))
vi.mock('@/hooks/useSearch', () => ({
  useSearch: (o: { input: string; scope: string }) => {
    asked(o.input, o.scope)
    return result
  },
}))
vi.mock('@/hooks/useScreenChange', () => ({ useIsSmallScreen: () => false }))
vi.mock('@/hooks/useWhen', () => ({ useWhen: () => () => 'today' }))
vi.mock('@/hooks/dom', () => ({ focusMessageInput: note('focus') }))
vi.mock('@/platform', () => ({ default: { type: 'desktop' } }))
vi.mock('@/stores/scrollActions', () => ({ showMessage: note('show') }))
vi.mock('@/stores/sessionActions', () => ({ switchCurrentSession: note('switch') }))
vi.mock('@/components/knowledge-base/GetLocalModel', () => ({ GetLocalModel: () => <div>get the model</div> }))
const ui = {
  openSearchDialog: true,
  setOpenSearchDialog: note('open'),
  openChatFind: note('find'),
  closeChatFind: note('closeFind'),
  setNotesSource: note('source'),
}
vi.mock('@/stores/uiStore', () => ({ useUIStore: (pick: (s: typeof ui) => unknown) => pick(ui) }))

const { default: SearchDialog } = await import('./SearchDialog')

const row = (key: string, more: Partial<FoundItem> = {}): FoundItem => ({
  key,
  kind: 'message',
  id: 'c1',
  messageId: key,
  title: key,
  text: key,
  at: 1,
  titleParts: [{ text: key, hit: false }],
  line: [
    { text: 'white ', hit: false },
    { text: 'tiles', hit: true },
  ],
  score: 1,
  ...more,
})
const found = (rows: FoundItem[], more: Partial<SearchResult> = {}): SearchResult => ({
  input: '',
  scope: 'all',
  words: 'tiles',
  rows,
  total: rows.length,
  running: false,
  noModel: false,
  ...more,
})
const show = () =>
  render(
    <MantineProvider>
      <SearchDialog />
    </MantineProvider>
  )
const field = () => screen.getByRole('combobox')
const press = (key: string, more = {}) => fireEvent.keyDown(field(), { key, ...more })
const chosen = () =>
  screen
    .getAllByRole('option')
    .filter((o) => o.getAttribute('aria-selected') === 'true')
    .map((o) => o.dataset.key)

beforeEach(() => {
  calls.length = 0
  params = {}
  asked.mockClear()
  Element.prototype.scrollIntoView = () => undefined
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})
afterEach(cleanup)

describe('the search window', () => {
  it('marks the words, and says what was found by meaning', () => {
    result = found([row('a'), row('b', { near: true, more: 4 })])
    show()
    expect(document.querySelectorAll('mark')).toHaveLength(2)
    expect(screen.getAllByText('by meaning')).toHaveLength(1)
    expect(screen.getByTestId('search-total').textContent).toBe('2')
  })

  it('is driven from the keyboard: arrows, Enter, and Tab for where to search', () => {
    params = { sessionId: 'c1' }
    result = found([row('a'), row('b')])
    show()
    expect(chosen()).toEqual(['a'])
    press('ArrowDown')
    press('ArrowDown')
    expect(chosen()).toEqual(['b'])
    press('Tab')
    expect(asked).toHaveBeenLastCalledWith('', 'fragments')
    press('Tab')
    expect(asked).toHaveBeenLastCalledWith('', 'chat')
    expect(field().getAttribute('aria-activedescendant')).toBe('search-result-0')
  })

  it('opens a message at its words, and one found by meaning at the message', () => {
    result = found([row('a'), row('b', { near: true, id: 'c2' })])
    show()
    press('Enter')
    expect(calls).toEqual([
      ['open', false],
      ['find', 'c1', 'tiles', 'a'],
      ['switch', 'c1'],
    ])
    calls.length = 0
    fireEvent.click(screen.getAllByRole('option')[1])
    expect(calls).toEqual([['open', false], ['closeFind'], ['show', 'c2', 'b'], ['switch', 'c2']])
  })

  it('opens a fragment, and a file in the notes folder', () => {
    result = found([row('n', { kind: 'note', id: 'n' }), row('f', { kind: 'file', id: 'p.md' })])
    show()
    press('Enter')
    fireEvent.click(screen.getAllByRole('option')[1])
    expect(calls.filter((c) => c[0] === 'source')).toEqual([
      ['source', 'rebox'],
      ['source', 'folder'],
    ])
    expect(calls.filter((c) => c[0] === 'navigate')).toMatchObject([
      ['navigate', { to: '/notes', search: { open: 'n' } }],
      ['navigate', { to: '/notes', search: { open: 'p.md' } }],
    ])
  })

  it('does not open a result of the letters before: Enter waits for those of the last ones', async () => {
    result = found([row('old')])
    const view = show()
    fireEvent.change(field(), { target: { value: 'grout' } })
    press('Enter')
    expect(calls).toEqual([])
    result = found([row('new')], { input: 'grout' })
    await act(async () =>
      view.rerender(
        <MantineProvider>
          <SearchDialog />
        </MantineProvider>
      )
    )
    expect(calls).toContainEqual(['find', 'c1', 'tiles', 'new'])
  })

  it('says that nothing was found, and offers the model only where it is missed', () => {
    result = found([], { input: 'grout', noModel: true })
    show()
    fireEvent.change(field(), { target: { value: 'grout' } })
    expect(screen.getByText('Nothing found')).toBeTruthy()
    expect(screen.getByText('get the model')).toBeTruthy()
    cleanup()
    result = found(
      ['a', 'b', 'c', 'd', 'e'].map((k) => row(k)),
      { noModel: true }
    )
    show()
    expect(screen.queryByText('get the model')).toBeNull()
  })
})
