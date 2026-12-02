import { describe, expect, it } from 'vitest'

import { isOpenableLink, sliceTextWithEllipsis } from './util'

describe('isOpenableLink', () => {
  it('allows web and mail links', () => {
    expect(isOpenableLink('https://github.com/reproart/rebox')).toBe(true)
    expect(isOpenableLink('HTTPS://github.com/reproart/rebox')).toBe(true)
    expect(isOpenableLink('http://127.0.0.1:11434')).toBe(true)
    expect(isOpenableLink('mailto:support@example.com')).toBe(true)
  })

  it('refuses other protocols and what is not a link', () => {
    expect(isOpenableLink('file:///etc/passwd')).toBe(false)
    expect(isOpenableLink('javascript:alert(1)')).toBe(false)
    expect(isOpenableLink('rebox://mcp/install?server=x')).toBe(false)
    expect(isOpenableLink('')).toBe(false)
    expect(isOpenableLink('not a link')).toBe(false)
  })
})

describe('sliceTextWithEllipsis', () => {
  it('returns original text if length <= maxLength', () => {
    const text = 'short text'
    expect(sliceTextWithEllipsis(text, text.length)).toBe(text)
  })

  it('slices long text without adding ellipsis marker', () => {
    const text = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
    const result = sliceTextWithEllipsis(text, 20)

    expect(result.length).toBeGreaterThan(0)
    expect(result.length).toBeLessThanOrEqual(text.length)
    expect(result).not.toContain('...')
  })

  it('contains beginning and end of original text', () => {
    const text = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
    const result = sliceTextWithEllipsis(text, 20)

    expect(result.startsWith(text.slice(0, 1))).toBe(true)
    expect(result.endsWith(text.slice(-1))).toBe(true)
  })
})
