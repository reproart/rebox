import { describe, expect, it } from 'vitest'
import { diffRows } from './FileDiff'

describe('diffRows', () => {
  it('shows changed lines with context and the line numbers of both versions', () => {
    const before = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n')
    const after = before.replace('line 6', 'line six').replace('line 12', 'line 12\nline 13')
    const { rows, added, removed } = diffRows(before, after)
    expect({ added, removed }).toEqual({ added: 3, removed: 2 })
    expect(rows[0]).toEqual({ kind: 'gap' })
    expect(rows).toContainEqual({ kind: 'del', text: 'line 6', oldNo: 6 })
    expect(rows).toContainEqual({ kind: 'add', text: 'line six', newNo: 6 })
    expect(rows).toContainEqual({ kind: 'ctx', text: 'line 5', oldNo: 5, newNo: 5 })
    expect(rows).toContainEqual({ kind: 'add', text: 'line 13', newNo: 13 })
    expect(rows).not.toContainEqual(expect.objectContaining({ text: 'line 1' }))
  })

  it('a new file is all additions; the same text has no rows', () => {
    expect(diffRows('', 'a\nb\n')).toMatchObject({ added: 2, removed: 0 })
    expect(diffRows('same\n', 'same\n').rows).toEqual([])
  })
})
