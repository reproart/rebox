/** @vitest-environment jsdom */
import { MantineProvider } from '@mantine/core'
import type { Message, RequestSummary } from '@shared/types'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { keepRequest } from '@/packages/request-snapshots'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o: Record<string, unknown> = {}) => key.replace(/\{\{(\w+)\}\}/g, (_, k) => String(o[k])),
    i18n: { language: 'en' },
  }),
}))
vi.mock('@ebay/nice-modal-react', () => ({ default: { show: vi.fn() } }))

import { WhatModelSaw } from './WhatModelSaw'

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })) as never
})
afterEach(cleanup)

const seen: RequestSummary = {
  messages: 3,
  leftOut: 0,
  files: [],
  recall: [],
  shortenedResults: 0,
  leftOutCalls: 0,
  tools: 2,
  webSearch: false,
  tokens: { conversation: 100, standing: 2000, once: 0 },
}
const show = (id: string, over: Partial<RequestSummary> = {}, onClose?: () => void) =>
  render(
    <MantineProvider>
      <WhatModelSaw message={{ id, role: 'assistant', seen: { ...seen, ...over } } as Message} onClose={onClose} />
    </MantineProvider>
  )

describe('WhatModelSaw', () => {
  it('leaves out the lines that have nothing to say', () => {
    show('a', {}, () => {})
    const text = screen.getByTestId('what-model-saw').textContent ?? ''
    expect(text).toContain('Messages: 3')
    expect(text).not.toMatch(/Attachments|Found in memory|Earlier tool results|left out|for this message only/)
  })

  it('names what went and how', () => {
    show('b', { leftOut: 4, files: [{ name: 'log.txt', how: 'beginning' }], shortenedResults: 2 }, () => {})
    const text = screen.getByTestId('what-model-saw').textContent ?? ''
    expect(text).toContain('left out: 4')
    expect(text).toContain('log.txt (its beginning, the rest on request)')
    expect(text).toContain('shortened to a note: 2')
  })

  it('offers the whole request only while it is kept, and says so otherwise', () => {
    keepRequest('kept', { tools: [], messages: [{ role: 'user', content: 'hi' }] })
    show('kept', {}, () => {})
    expect(screen.getByText('Show the whole request')).toBeTruthy()
    cleanup()
    show('gone', {}, () => {})
    expect(screen.queryByText('Show the whole request')).toBeNull()
  })

  it('goes off the screen when it was opened from the menu', () => {
    const close = vi.fn()
    show('c', {}, close)
    fireEvent.click(screen.getByText('What the model saw'))
    expect(close).toHaveBeenCalled()
  })
})
