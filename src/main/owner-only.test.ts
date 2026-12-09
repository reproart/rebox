import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { restrictMatching, restrictToOwner } from './owner-only'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebox-owner-only-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

const mode = (file: string) => fs.statSync(file).mode & 0o777

describe.skipIf(process.platform === 'win32')('owner-only files', () => {
  it('takes group and others away from a file, once', () => {
    const file = path.join(dir, 'config.json')
    fs.writeFileSync(file, '{}', { mode: 0o644 })
    expect(restrictToOwner(file)).toBe(true)
    expect(mode(file)).toBe(0o600)
    expect(restrictToOwner(file)).toBe(false) // already private: nothing to change
  })

  it('does not fail for a missing file', () => {
    expect(restrictToOwner(path.join(dir, 'nope'))).toBe(false)
  })

  it('does the matching files of a folder only', () => {
    const a = path.join(dir, 'config-backup-1.json')
    const b = path.join(dir, 'other.txt')
    fs.writeFileSync(a, '{}', { mode: 0o644 })
    fs.writeFileSync(b, 'x', { mode: 0o644 })
    expect(restrictMatching(dir, (n) => n.startsWith('config-backup-'))).toBe(1)
    expect(mode(a)).toBe(0o600)
    expect(mode(b)).toBe(0o644)
    expect(restrictMatching(path.join(dir, 'missing'), () => true)).toBe(0)
  })
})
