// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  setSettings: vi.fn(),
  ui: {} as Record<string, unknown>,
  share: vi.fn(),
  only: vi.fn(),
  remove: vi.fn(),
  allowWrite: vi.fn(),
  foldersOn: vi.fn(),
  basesSupported: true,
  status: null as null | { state: string; error?: string },
  setBook: vi.fn(),
  book: undefined as undefined | { path: string; title: string; author: string },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@ebay/nice-modal-react', () => ({ default: { show: vi.fn() } }))
vi.mock('@/platform', () => ({ default: { type: 'desktop' } }))
vi.mock('@/modals/Settings', () => ({ navigateToSettings: vi.fn() }))
vi.mock('@/packages/books', () => ({ books: {} }))
vi.mock('@/packages/zim', () => ({ chooseZimFiles: vi.fn() }))
vi.mock('@/packages/knowledge-base-files', () => ({ knowledgeBaseFileTypes: () => ({ accept: '' }) }))
vi.mock('@/packages/mcp/files', () => ({
  addSharedFolder: vi.fn(),
  onlySharedFolder: h.only,
  removeSharedFolder: h.remove,
  setFilesAllowWrite: h.allowWrite,
  setFoldersOn: h.foldersOn,
  shareFolder: h.share,
}))
vi.mock('@/hooks/knowledge-base', () => ({
  useKnowledgeBasesSupported: () => h.basesSupported,
  useKnowledgeBases: () => ({
    data: [
      { id: 1, name: 'Contracts' },
      { id: 2, name: 'Papers' },
    ],
  }),
}))
vi.mock('@/hooks/mcp', () => ({ useMCPServerStatus: () => h.status }))
vi.mock('@/hooks/zim', () => ({ useZimLibrary: () => ({ status: { books: [], kiwix: {} }, files: [] }) }))
vi.mock('@/stores/toastActions', () => ({ add: vi.fn() }))
vi.mock('@/stores/settingsStore', () => ({
  useSettingsStore: (pick: (s: unknown) => unknown) => pick({ ...h.settings, setSettings: h.setSettings }),
}))
vi.mock('@/stores/uiStore', () => ({ useUIStore: (pick: (s: unknown) => unknown) => pick(h.ui) }))
vi.mock('./useChatBook', () => ({ useChatBook: () => ({ book: h.book, setBook: h.setBook }) }))

import { SourcesMenu } from './SourcesMenu'

window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
})) as never
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never

const files = (over: Record<string, unknown>, on = true) => {
  h.settings = { mcp: { enabledBuiltinServers: on ? ['files'] : [], servers: [], ...over } }
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  h.ui = { recentBooks: [] }
  h.book = undefined
  h.status = null
  h.basesSupported = true
  files({}, false)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

type Props = ComponentProps<typeof SourcesMenu>
/** drawn as on a small screen, where the menu opens by a click */
async function open(over: Partial<Props> = {}) {
  const props: Props = {
    session: null,
    isNewSession: true,
    isSmallScreen: true,
    iconSize: 18,
    webBrowsing: false,
    onWebBrowsingChange: vi.fn(),
    knowledgeBases: [],
    onKnowledgeBasesChange: vi.fn(),
    zimBooks: [],
    onToggleZimBook: vi.fn(),
    ...over,
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider env="test">
        <SourcesMenu {...props} />
      </MantineProvider>
    </QueryClientProvider>
  )
  fireEvent.click(screen.getByTestId('sources-button'))
  await screen.findByTestId('sources-menu')
  return props
}
const expand = (id: string) => {
  fireEvent.click(screen.getByTestId(`source-${id}`))
  vi.setSystemTime(Date.now() + 1000)
}

describe('SourcesMenu', () => {
  it('names what is on, on the button', async () => {
    files({ fileAccess: { folders: ['/home/me/Office'], allowWrite: true } })
    await open({ webBrowsing: true, knowledgeBases: [{ id: 1, name: 'Contracts' }] })
    expect(screen.getByTestId('sources-button').getAttribute('aria-label')).toBe(
      'Sources: Internet, Knowledge bases, Folders'
    )
  })

  it('turns the web on with one click, and chooses several bases', async () => {
    const props = await open({ knowledgeBases: [{ id: 1, name: 'Contracts' }] })
    fireEvent.click(screen.getByTestId('source-web'))
    expect(props.onWebBrowsingChange).toHaveBeenCalledWith(true)
    expand('bases')
    fireEvent.click(screen.getByText('Papers'))
    expect(props.onKnowledgeBasesChange).toHaveBeenCalledWith([
      { id: 1, name: 'Contracts' },
      { id: 2, name: 'Papers' },
    ])
  })

  it('does not offer knowledge bases where they cannot work (Windows ARM)', async () => {
    h.basesSupported = false
    await open()
    expect(screen.queryByTestId('source-bases')).toBeNull()
    expect(screen.getByTestId('source-book')).toBeTruthy()
  })

  it('does not take the second click of a double click for a choice', async () => {
    const props = await open()
    fireEvent.click(screen.getByTestId('source-bases'))
    fireEvent.click(screen.getByText('Papers'))
    expect(props.onKnowledgeBasesChange).not.toHaveBeenCalled()
  })

  it('takes a folder off, and puts a recent one back', async () => {
    files({ fileAccess: { folders: ['/home/me/Office'], allowWrite: true }, recentFolders: ['/home/me/Old'] })
    await open()
    expand('folders')
    fireEvent.click(screen.getByTitle('/home/me/Office'))
    expect(h.remove).toHaveBeenCalledWith('/home/me/Office')
    fireEvent.click(screen.getByTitle('/home/me/Old'))
    expect(h.share).toHaveBeenCalledWith('/home/me/Old')
  })

  it('has one switch for all the folders', async () => {
    files({ fileAccess: { folders: ['/a/One', '/a/Two'], allowWrite: true } })
    await open()
    fireEvent.click(screen.getByTestId('source-switch-folders'))
    expect(h.foldersOn).toHaveBeenCalledWith(false)
    // the row itself still unfolds the list
    expect(screen.queryByTitle('/a/One')).toBeNull()
    cleanup()
    files({ fileAccess: { folders: [], allowWrite: true } }, false)
    await open()
    expect(screen.queryByTestId('source-switch-folders')).toBeNull()
  })

  it('lets the model into one folder only, when Files was off with several folders kept', async () => {
    files({ fileAccess: { folders: ['/a/One', '/a/Two'], allowWrite: true } }, false)
    await open()
    expect(screen.getByTestId('sources-button').getAttribute('aria-label')).toBe('Sources: nothing is on')
    expand('folders')
    fireEvent.click(screen.getByTitle('/a/Two'))
    expect(h.only).toHaveBeenCalledWith('/a/Two')
    expect(h.share).not.toHaveBeenCalled()
  })

  it('says when the copilot of the chat does not use folders', async () => {
    files({ fileAccess: { folders: ['/a/One'], allowWrite: true } })
    await open({ chatServers: ['core'] })
    expect(screen.getByTestId('source-folders').textContent).toContain('off in this chat')
    expect(screen.getByTestId('sources-button').getAttribute('aria-label')).toBe('Sources: nothing is on')
  })

  it('does not show folders as on when the user refused access, and offers reading only', async () => {
    files({ fileAccess: { folders: ['/a/One'], allowWrite: true } })
    h.status = { state: 'idle', error: 'The user did not allow it.' }
    await open()
    expect(screen.getByTestId('sources-button').getAttribute('aria-label')).toBe('Sources: nothing is on')
    expand('folders')
    fireEvent.click(screen.getByText('Allow reading only'))
    expect(h.allowWrite).toHaveBeenCalledWith(false)
  })

  it('attaches a recent book, and takes the attached one off', async () => {
    h.book = { path: '/b/one.epub', title: 'One', author: 'A' }
    h.ui = { recentBooks: [{ path: '/b/two.epub', title: 'Two', author: 'B' }] }
    await open()
    expand('book')
    fireEvent.click(screen.getByTitle('/b/two.epub'))
    expect(h.setBook).toHaveBeenLastCalledWith({ path: '/b/two.epub', title: 'Two', author: 'B' })
    fireEvent.click(screen.getByTitle('/b/one.epub'))
    expect(h.setBook).toHaveBeenLastCalledWith(undefined)
  })
})
