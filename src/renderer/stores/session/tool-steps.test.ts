import { describe, expect, it, vi } from 'vitest'

vi.mock('../settingsStore', () => ({ settingsStore: { getState: () => ({ mcp: { maxToolSteps: 7 } }) } }))
vi.mock('i18next', () => ({
  t: (key: string, opts?: { count?: number }) => key.replace('{{count}}', String(opts?.count)),
}))

const { getMaxToolSteps, getStepLimitInfoPart } = await import('./tool-steps')

describe('tool steps', () => {
  it('reads the limit from settings', () => {
    expect(getMaxToolSteps()).toBe(7)
  })

  it('adds an info part only when the reply stopped on tool calls', () => {
    expect(getStepLimitInfoPart('stop', 7)).toEqual([])
    expect(getStepLimitInfoPart(undefined, 7)).toEqual([])
    const parts = getStepLimitInfoPart('tool-calls', 7)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({ type: 'info' })
    expect((parts[0] as { text: string }).text).toContain('7')
  })
})
