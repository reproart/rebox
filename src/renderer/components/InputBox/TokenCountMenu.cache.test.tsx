// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? key.replace(/\{\{(\w+)\}\}/g, (_, name) => String(options[name])) : key,
  }),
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

const { default: TokenCountMenu } = await import('./TokenCountMenu')

afterEach(cleanup)

const base = { currentInputTokens: 10, contextTokens: 100, totalTokens: 110 }
const show = (props: Record<string, unknown>) =>
  render(
    <MantineProvider env="test">
      <TokenCountMenu {...base} {...props}>
        <span>tokens</span>
      </TokenCountMenu>
    </MantineProvider>
  )

describe('the prompt cache in the token menu', () => {
  it('shows the share over the last answers', () => {
    show({ cache: { percent: 94, answers: 3 } })
    expect(screen.getByTestId('cache-line').textContent).toContain('94%')
    expect(screen.queryByTestId('cache-drop')).toBeNull()
  })

  it('says so when the last answer lost the cache', () => {
    show({ cache: { percent: 69, answers: 4 }, cacheDrop: { before: 94, after: 3 } })
    expect(screen.getByTestId('cache-drop').textContent).toContain('only 3% (before: 94%)')
  })

  it('has no line when the provider says nothing', () => {
    show({ cache: null })
    expect(screen.queryByTestId('cache-line')).toBeNull()
  })
})

describe('what Rebox adds to every request', () => {
  it('has a line of its own in the token menu', () => {
    show({ overheadTokens: 900 })
    expect(screen.getByTestId('overhead-line').textContent).toBe('Rules and tools:900')
  })

  it('has no line before the first answer, when it is not known', () => {
    show({})
    expect(screen.queryByTestId('overhead-line')).toBeNull()
  })
})
