// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import type { Message, MessageToolCallPart } from '@shared/types'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  Trans: ({ children }: { children?: unknown }) => children,
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars ? Object.entries(vars).reduce((s, [k, v]) => s.replace(`{{${k}}}`, String(v)), key) : key,
  }),
}))

// jsdom has no matchMedia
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

const { ActivityGroupUI } = await import('./ActivityGroup')

afterEach(cleanup)

const page = (id: string, url: string, failed: boolean): MessageToolCallPart =>
  ({
    type: 'tool-call',
    state: failed ? 'error' : 'result',
    toolCallId: id,
    toolName: 'parse_link',
    args: { url },
    result: failed ? { error: `HTTP 401 from ${url}` } : { title: 'A page', content: 'text' },
  }) as MessageToolCallPart

const message = { id: 'm', role: 'assistant', contentParts: [] } as unknown as Message

function renderGroup(items: MessageToolCallPart[]) {
  return render(
    <MantineProvider>
      <ActivityGroupUI
        group={{ type: 'activity_group', items }}
        message={message}
        live={false}
        onCopyReasoningContent={() => () => {}}
      />
    </MantineProvider>
  )
}

describe('a group of steps in which one failed', () => {
  it('is closed, and says on its closed line that a step failed', () => {
    renderGroup([page('a', 'https://a.example/', false), page('b', 'https://b.example/', true)])
    const toggle = screen.getByRole('button', { name: /Worked on the answer/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByText(/Failed: 1/)).toBeTruthy()
  })

  it('opens on a click, and the failed step inside is closed too until it is clicked', () => {
    renderGroup([page('a', 'https://a.example/', false), page('b', 'https://b.example/', true)])
    fireEvent.click(screen.getByRole('button', { name: /Worked on the answer/ }))
    const rows = screen.getAllByRole('button', { name: /Parse Link|parse_link/i })
    const failed = rows.find((r) => /b\.example/.test(r.textContent ?? ''))
    expect(failed?.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(failed as HTMLElement)
    expect(failed?.getAttribute('aria-expanded')).toBe('true')
  })
})
