// @vitest-environment node
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearGrantedPaths, grantPath, isPathGranted } from './granted-paths'

const abs = (name: string) => path.resolve('/tmp', name)

describe('granted paths', () => {
  beforeEach(clearGrantedPaths)

  it('knows a path the user handed over, in any spelling of it', () => {
    grantPath(abs('notes/a.md'))
    expect(isPathGranted(abs('notes/a.md'))).toBe(true)
    expect(isPathGranted(abs('notes/../notes/a.md'))).toBe(true)
  })

  it('refuses a path nobody handed over', () => {
    grantPath(abs('a.md'))
    expect(isPathGranted(abs('b.md'))).toBe(false)
    expect(isPathGranted(abs('a.md.bak'))).toBe(false)
    expect(isPathGranted('/etc/passwd')).toBe(false)
  })

  it('refuses relative and non-string input', () => {
    grantPath('relative/a.md')
    expect(isPathGranted('relative/a.md')).toBe(false)
    expect(isPathGranted(undefined as unknown as string)).toBe(false)
    expect(isPathGranted('')).toBe(false)
  })

  it('forgets a grant after an hour', () => {
    const t0 = 1_000_000
    grantPath(abs('a.md'), t0)
    expect(isPathGranted(abs('a.md'), t0 + 59 * 60 * 1000)).toBe(true)
    expect(isPathGranted(abs('a.md'), t0 + 61 * 60 * 1000)).toBe(false)
  })

  it('keeps the most recent grants when there are too many', () => {
    for (let i = 0; i < 5100; i++) grantPath(abs(`f${i}.md`))
    expect(isPathGranted(abs('f5099.md'))).toBe(true)
    expect(isPathGranted(abs('f0.md'))).toBe(false)
  })
})
