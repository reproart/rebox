import { describe, expect, it } from 'vitest'
import { createRateGate } from './rate-gate'

describe('createRateGate', () => {
  it('starts calls at least the interval apart, in order', async () => {
    const gate = createRateGate(60)
    const starts: number[] = []
    const t0 = Date.now()
    await Promise.all([1, 2, 3].map((n) => gate(async () => starts.push(Date.now() - t0) && n)))
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(55)
    expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(55)
  })

  it('does not delay the first call', async () => {
    const gate = createRateGate(500)
    const t0 = Date.now()
    await gate(async () => 1)
    expect(Date.now() - t0).toBeLessThan(100)
  })

  it('keeps going after a task fails', async () => {
    const gate = createRateGate(10)
    await expect(gate(async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
    await expect(gate(async () => 'ok')).resolves.toBe('ok')
  })

  it('refuses to start once aborted', async () => {
    const gate = createRateGate(10)
    const ac = new AbortController()
    ac.abort()
    await expect(gate(async () => 'x', ac.signal)).rejects.toThrow()
  })
})
