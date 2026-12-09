// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import { MantineProvider } from '@mantine/core'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../common/ScalableIcon', () => ({ ScalableIcon: () => null }))

const { VoiceInputButton } = await import('./VoiceInputButton')

// jsdom has no matchMedia, which Mantine's provider asks for
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  addListener: () => undefined,
  removeListener: () => undefined,
  dispatchEvent: () => false,
  onchange: null,
})) as unknown as typeof window.matchMedia

afterEach(cleanup)

const show = (phase: 'idle' | 'starting' | 'recording' | 'transcribing') =>
  render(
    <MantineProvider>
      <VoiceInputButton phase={phase} seconds={7} level={0.5} onClick={() => undefined} />
    </MantineProvider>
  )

describe('VoiceInputButton', () => {
  it('has no tooltip: neither a Mantine Tooltip nor a title (a hint on every press is noise)', () => {
    const source = fs.readFileSync(path.resolve(__dirname, 'VoiceInputButton.tsx'), 'utf8')
    expect(source).not.toMatch(/\bTooltip\b.*from|<Tooltip|\btitle=/)
    for (const phase of ['idle', 'starting', 'recording', 'transcribing'] as const) {
      const { container } = show(phase)
      expect(container.querySelector('[title]')).toBeNull()
      cleanup()
    }
  })

  it('keeps its label for screen readers, and the timer while recording', () => {
    const { container, getByText } = show('recording')
    expect(container.querySelector('button')?.getAttribute('aria-label')).toBe(
      'Stop and recognize (Esc drops the recording)'
    )
    expect(getByText('0:07')).toBeTruthy()
  })
})
