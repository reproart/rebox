import { describe, expect, it } from 'vitest'
import { clampNarrowWidth } from './narrow-width'

describe('the width of the narrow text', () => {
  it('stays between its limits, and is the usual one for what is not a number', () => {
    expect(clampNarrowWidth(120)).toBe(120)
    expect(clampNarrowWidth(10)).toBe(60)
    expect(clampNarrowWidth(500)).toBe(160)
    expect(clampNarrowWidth(Number.NaN)).toBe(100)
  })
})
