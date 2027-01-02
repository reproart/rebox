// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  changed: [] as unknown[],
  encrypted: true,
  exported: vi.fn(),
  copies: vi.fn(async () => [
    { filename: 'a', createdAt: 0, valid: true, providers: 2, copilots: 1, size: 10 },
    { filename: 'b', createdAt: 0, valid: false, providers: 0, copilots: 0, size: 0 },
  ]),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/platform', () => ({
  default: {
    type: 'desktop',
    configBackupsList: h.copies,
    backupBlobsInfo: async () => ({ count: 1, bytes: 5 }),
  },
}))
vi.mock('@/router', () => ({ router: { navigate: vi.fn() } }))
vi.mock('@/storage', () => ({ default: { getAllKeys: async () => [], getItem: async () => null } }))
vi.mock('@/stores/chatStore', () => ({ getMetaStorage: vi.fn(), recoverSessionList: vi.fn() }))
vi.mock('@/packages/backup/platform-bridge', () => ({ getArchiveBridge: () => ({}) }))
vi.mock('@/packages/backup/export', async (original) => ({
  ...(await original<object>()),
  exportToArchive: h.exported,
}))
vi.mock('@/components/settings/BackupImport', () => ({ BackupImport: () => null }))
vi.mock('@/hooks/useScreenChange', () => ({ useIsSmallScreen: () => false }))
vi.mock('@/stores/settingsStore', () => ({ useSettingsStore: (pick: (s: unknown) => unknown) => pick(h.settings) }))

const { RouteComponent } = await import('./general')

const show = async (tab?: string) => {
  render(
    <MantineProvider>
      <RouteComponent />
    </MantineProvider>
  )
  if (tab) fireEvent.click(screen.getByRole('tab', { name: tab }))
  await act(async () => {})
}
const press = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))

beforeEach(() => {
  h.changed = []
  h.encrypted = true
  h.exported.mockReset().mockResolvedValue({ cancelled: true })
  h.copies.mockClear()
  h.settings = {
    setSettings: (x: unknown) => h.changed.push(x),
    language: 'en',
    theme: 0,
    fontSize: 14,
    startupPage: 'home',
    autoUpdate: true,
    proxy: '',
  }
  window.electronAPI = {
    invoke: async (channel: string) =>
      channel === 'secrets:status' ? { encrypted: h.encrypted, platform: 'darwin' } : { stay: true, asks: false },
  } as unknown as typeof window.electronAPI
  window.matchMedia = ((media: string) => ({
    matches: false,
    media,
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

it('the look: each choice is saved in the form the app reads', async () => {
  await show()
  await press('Dark')
  await press('Serif')
  await press('Last chat')
  // the theme as a number (Theme.Dark)
  expect(h.changed).toEqual([{ theme: 0 }, { messageFont: 'serif' }, { startupPage: 'session' }])
})

it('work and network: switches and the proxy', async () => {
  await show('Work and network')
  fireEvent.click(screen.getByLabelText('Background network requests'))
  fireEvent.click(screen.getByLabelText('Automatic updates'))
  fireEvent.change(screen.getByLabelText('Network Proxy'), { target: { value: 'socks5://a' } })
  expect(h.changed).toEqual([{ backgroundNetwork: false }, { autoUpdate: false }, { proxy: 'socks5://a' }])
  expect((screen.getByTestId('background-stay') as HTMLInputElement).checked).toBe(true)
})

it('data: what is ticked is saved, without keys unless asked for', async () => {
  await show('Data')
  expect((screen.getByLabelText('API KEY & License') as HTMLInputElement).checked).toBe(false)
  fireEvent.click(screen.getByLabelText('My Copilots'))
  await press('Export Selected Data')
  const [items, withFiles] = h.exported.mock.calls[0]
  expect(items).toHaveLength(3)
  expect(withFiles).toBe(true)
  // files of chats do not go without the chats
  fireEvent.click(screen.getByLabelText('Chat History'))
  await press('Export Selected Data')
  expect(h.exported.mock.calls[1][1]).toBe(false)
})

it('data: the automatic copies are read only when they are looked at', async () => {
  await show('Data')
  expect(h.copies).not.toHaveBeenCalled()
  await press(/^Automatic copies of settings/)
  const fold = screen.getByRole('region', { name: 'Automatic copies of settings' })
  const buttons = within(fold).getAllByRole('button', { name: 'Restore' }) as HTMLButtonElement[]
  expect(buttons.map((b) => b.disabled)).toEqual([false, true])
})

it('data: keys that are not encrypted are told of without a click', async () => {
  h.encrypted = false
  await show('Data')
  expect(screen.getByText(/Keys are kept in the settings file as they are/)).toBeTruthy()
})
