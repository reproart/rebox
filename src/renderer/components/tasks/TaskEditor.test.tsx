// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}))
vi.mock('@/hooks/useCopilots', () => ({
  useMyCopilots: () => ({ copilots: [{ id: 'c1', name: 'Analyst', prompt: 'p' }] }),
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

const { TaskEditor } = await import('./TaskEditor')

afterEach(cleanup)

function renderEditor(telegramConnected: boolean) {
  const onSave = vi.fn()
  const onCancel = vi.fn()
  render(
    <MantineProvider env="test">
      <TaskEditor telegramConnected={telegramConnected} onSave={onSave} onCancel={onCancel} />
    </MantineProvider>
  )
  return { onSave, onCancel, save: () => screen.getByText('Save').closest('button') as HTMLButtonElement }
}

describe('TaskEditor', () => {
  it('cannot be saved without a name and a question, and then saves them with a daily schedule at 08:00', () => {
    const { onSave, save } = renderEditor(true)
    expect(save().disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Morning news' } })
    expect(save().disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('What to ask'), { target: { value: 'Summarize the news' } })
    expect(save().disabled).toBe(false)
    fireEvent.click(save())
    expect(onSave).toHaveBeenCalledWith({
      name: 'Morning news',
      prompt: 'Summarize the news',
      copilotId: undefined,
      schedule: { kind: 'daily', time: '08:00' },
      telegram: true,
    })
  })

  it('takes the time that was typed, and Telegram only when it is connected', () => {
    const { onSave, save } = renderEditor(false)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'A' } })
    fireEvent.change(screen.getByLabelText('What to ask'), { target: { value: 'B' } })
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '21:45' } })
    expect(screen.getByText(/Connect Telegram in Settings/)).toBeTruthy()
    fireEvent.click(save())
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ schedule: { kind: 'daily', time: '21:45' }, telegram: false })
    )
  })

  it('cancels', () => {
    const { onCancel } = renderEditor(true)
    fireEvent.click(screen.getByText('cancel'))
    expect(onCancel).toHaveBeenCalled()
  })
})
