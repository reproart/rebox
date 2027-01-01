// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  ui: {} as Record<string, unknown>,
  changed: [] as unknown[],
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/platform', () => ({ default: { type: 'desktop' } }))
vi.mock('@/storage', () => ({ default: {} }))
vi.mock('@/storage/StoreStorage', () => ({ StorageKeyGenerator: { picture: (k: string) => k } }))
vi.mock('@/components/Image', () => ({ ImageInStorage: () => null, handleImageInputAndSave: vi.fn() }))
vi.mock('@/components/common/Avatar', () => ({ AssistantAvatar: () => null, UserAvatar: () => null }))
vi.mock('@/packages/books', () => ({ books: { chooseFolder: async () => ({ canceled: false, path: '/books' }) } }))
vi.mock('@/packages/notes-folder', () => ({ notesFolder: { choose: async () => ({ canceled: true }) } }))
vi.mock('@/stores/toastActions', () => ({ add: vi.fn() }))
vi.mock('@/stores/settingsStore', () => ({
  useSettingsStore: (pick: (s: unknown) => unknown) => pick(h.settings),
  getPlatformDefaultDocumentParser: () => ({ type: 'local' }),
}))
vi.mock('@/stores/uiStore', () => ({ useUIStore: (pick: (s: unknown) => unknown) => pick(h.ui) }))

const { ChatSettings, RouteComponent } = await import('./chat')

const note = (what: string) => (value: unknown) => h.changed.push(typeof value === 'object' ? value : [what, value])
const show = (tab?: string) => {
  render(
    <MantineProvider>
      <RouteComponent />
    </MantineProvider>
  )
  if (tab) fireEvent.click(screen.getByRole('tab', { name: tab }))
}

beforeEach(() => {
  h.changed = []
  h.settings = { setSettings: note('settings'), showModelName: true, chatMemory: 'chat' }
  h.ui = {
    widthFull: false,
    narrowWidth: 100,
    hideSidebarAfterChoice: false,
    setWidthFull: note('wide'),
    setNarrowWidth: note('narrow'),
    setHideSidebarAfterChoice: note('hide'),
  }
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

describe('the settings of chats', () => {
  it('change the look of all chats, the width of the text too', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Bubble' }))
    fireEvent.click(screen.getByRole('button', { name: 'Full width' }))
    fireEvent.click(screen.getByLabelText('Hide the sidebar after choosing an item in it'))
    fireEvent.click(screen.getByRole('button', { name: 'time' }))
    fireEvent.click(screen.getByRole('button', { name: 'model' }))
    expect(h.changed).toEqual([
      { messageLayout: 'bubble' },
      ['wide', true],
      ['hide', true],
      { showMessageTimestamp: true },
      { showModelName: false },
    ])
  })

  it('fold away what is seldom changed, and say what is inside', () => {
    show()
    const fold = screen.getByRole('button', { name: /Formatting in answers/ })
    expect(fold.textContent).toContain('LaTeX')
    expect(screen.queryByLabelText('Markdown Rendering')).toBeNull()
    fireEvent.click(fold)
    fireEvent.click(screen.getByLabelText('Markdown Rendering'))
    expect(h.changed).toEqual([{ enableMarkdownRendering: true }])
  })

  it('a look at an explanation does not flip the switch', () => {
    show('Answers')
    fireEvent.click(screen.getByRole('button', { name: /^Working rules: / }))
    expect(h.changed).toEqual([])
    // on until it is switched off
    fireEvent.click(screen.getByLabelText('Working rules'))
    expect(h.changed).toEqual([{ workingRules: false }])
  })

  it('choose how far the model may look, and the folders', async () => {
    show('Memory and notes')
    expect(screen.getByRole('button', { name: 'This chat' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'All chats' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Choose a folder' })[1])
    await vi.waitFor(() => expect(h.changed).toEqual([{ chatMemory: 'all' }, { booksFolder: '/books' }]))
  })
})

describe('how attached files are read', () => {
  const PLACE = 'PDF and Office files are read by'
  it('is folded away, and says so of the upload when the cloud is chosen', () => {
    show('Answers')
    expect(screen.queryByRole('group', { name: PLACE })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Attached files/ }))
    expect(screen.getByRole('group', { name: PLACE })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'MinerU' }))
    expect(h.changed).toEqual([{ extension: { documentParser: { type: 'mineru' } } }])
  })
  it('is open when a file could not be read, with the token that was given', () => {
    h.settings.extension = { webSearch: 1, documentParser: { type: 'mineru', mineru: { apiToken: 'abc' } } }
    render(
      <MantineProvider>
        <ChatSettings toFiles />
      </MantineProvider>
    )
    expect(screen.getByText(/are uploaded to MinerU/)).toBeTruthy()
    expect((screen.getByLabelText('MinerU API Token') as HTMLInputElement).value).toBe('abc')
    fireEvent.click(screen.getByRole('button', { name: 'This computer' }))
    // the token stays for the next time
    expect(h.changed).toEqual([
      { extension: { webSearch: 1, documentParser: { type: 'local', mineru: { apiToken: 'abc' } } } },
    ])
  })
})
