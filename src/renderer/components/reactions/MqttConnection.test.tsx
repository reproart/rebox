// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import type { MqttSettings, MqttStatus } from '@shared/reactions'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ saved: {} as Record<string, unknown>, save: vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/hooks/useReactions', () => ({
  reactionsApi: { mqtt: async () => h.saved, saveMqtt: h.save },
  useMqttPublishLog: () => [],
}))

import { MqttConnection } from './MqttConnection'

const show = async (saved: Partial<MqttSettings>, status?: MqttStatus) => {
  h.saved = { url: 'mqtt://a', publishAllowed: ['x'], publishConfirm: ['y'], enabled: false, ...saved }
  render(
    <MantineProvider>
      <MqttConnection status={status} />
    </MantineProvider>
  )
  await act(async () => {})
  return screen.getByTestId('mqtt-switch') as HTMLInputElement
}
const press = (el: HTMLElement) => act(async () => void fireEvent.click(el))

beforeEach(() => {
  h.save.mockReset().mockImplementation(async (s: object) => ({ ok: true, settings: s }))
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

it('connects and disconnects by the switch beside the state', async () => {
  const s = await show({})
  expect(screen.getByTestId('mqtt-state').textContent).toBe('Off')
  await press(s)
  expect(h.save).toHaveBeenLastCalledWith(expect.objectContaining({ url: 'mqtt://a', enabled: true }))
  expect(s.checked).toBe(true)
  // what is being typed is neither saved nor lost
  fireEvent.change(screen.getByLabelText('Broker address'), { target: { value: 'mqtt://half' } })
  await press(s)
  expect(h.save).toHaveBeenLastCalledWith({
    url: 'mqtt://a',
    username: undefined,
    publishAllowed: ['x'],
    publishConfirm: ['y'],
    enabled: false,
  })
  expect(s.checked).toBe(false)
  expect((screen.getByLabelText('Broker address') as HTMLInputElement).value).toBe('mqtt://half')
})

it('is on while it tries, and says that it is not connected', async () => {
  const s = await show({ enabled: true }, { state: 'error', error: 'refused', subscribed: [] })
  expect(s.checked).toBe(true)
  expect(screen.getByTestId('mqtt-state').textContent).toBe('Not connected')
  expect(screen.getByText('refused')).toBeTruthy()
})

it('opens the address instead when there is none, and shows why one is refused', async () => {
  const s = await show({ url: '' })
  const card = screen.getByRole('button', { name: 'MQTT connection' })
  await press(card)
  expect(card.getAttribute('aria-expanded')).toBe('false')
  await press(s)
  expect(h.save).not.toHaveBeenCalled()
  expect(card.getAttribute('aria-expanded')).toBe('true')
  h.save.mockResolvedValue({ ok: false, error: 'Not an address' })
  fireEvent.change(screen.getByLabelText('Broker address'), { target: { value: 'x' } })
  await press(s)
  expect(screen.getByText('Not an address')).toBeTruthy()
  expect(s.checked).toBe(false)
})
