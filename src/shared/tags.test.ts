import { describe, expect, it } from 'vitest'
import {
  displayName,
  extractTags,
  hasAllTags,
  isTagLine,
  nameWithoutTags,
  normalizeTag,
  tagCounts,
  tokenizeName,
  withTags,
  withoutTrailingTagLine,
} from './tags'

describe('tags in a chat name', () => {
  it('are a # at the start of a word, then a letter and at least one more character', () => {
    expect(extractTags('Sales report #work')).toEqual(['work'])
    expect(extractTags('#personal Budget plan #Home-2026 #работа')).toEqual(['personal', 'home-2026', 'работа'])
    expect(extractTags('Plain name')).toEqual([])
  })

  it('are not issue numbers, C#, a # inside a word, a lone # or a heading mark', () => {
    for (const name of [
      'Issue #1 and #42',
      'Learning C# basics',
      'a#bc',
      'Price # high',
      '# Heading',
      'Done #',
      '#!/bin/bash',
      '#a',
    ]) {
      expect(extractTags(name), name).toEqual([])
    }
  })

  it('are compared without regard to case, and listed once', () => {
    expect(extractTags('x #Work y #work #WORK')).toEqual(['work'])
    expect(normalizeTag('#Работа')).toBe('работа')
  })

  it('are cut out of the name as tokens that join back into the name', () => {
    const name = 'Sales #Work report #q4'
    const tokens = tokenizeName(name)
    expect(tokens).toEqual([
      { type: 'text', value: 'Sales ' },
      { type: 'tag', value: '#Work', tag: 'work' },
      { type: 'text', value: ' report ' },
      { type: 'tag', value: '#q4', tag: 'q4' },
    ])
    expect(tokens.map((t) => t.value).join('')).toBe(name)
    expect(nameWithoutTags(name)).toBe('Sales report')
    expect(nameWithoutTags('#only')).toBe('')
  })
})

describe('the filter by tags', () => {
  it('keeps a chat that has all the chosen tags, so each tag narrows the list', () => {
    expect(hasAllTags('Report #work #q4', ['work'])).toBe(true)
    expect(hasAllTags('Report #work #q4', ['Work', 'q4'])).toBe(true)
    expect(hasAllTags('Report #work', ['work', 'q4'])).toBe(false)
    expect(hasAllTags('No tags', ['work'])).toBe(false)
    expect(hasAllTags('No tags', [])).toBe(true)
  })

  it('counts every tag of the names, the most used first', () => {
    expect(tagCounts(['a #work', 'b #work #home', 'c #Home', 'd', 'e #zeta'])).toEqual([
      { tag: 'home', count: 2 },
      { tag: 'work', count: 2 },
      { tag: 'zeta', count: 1 },
    ])
    expect(tagCounts([])).toEqual([])
  })
})

describe('tags the user asks for in a message', () => {
  it('are taken from the prose, not from code, and not the words of C preprocessor lines', () => {
    expect(extractTags('Help me with the report #Work please #q4')).toEqual(['work', 'q4'])
    expect(extractTags('```c\n#include <stdio.h>\n#define X 1\n```\nwhy? #ctips')).toEqual(['ctips'])
    expect(extractTags('use `#fff` as the color, and #include here')).toEqual([])
    expect(extractTags('```\n#unclosed code #notatag')).toEqual([])
  })

  it('are added to the title when the title lacks them, and only those it lacks', () => {
    expect(withTags('Sales report', ['work', 'q4'])).toBe('Sales report #work #q4')
    expect(withTags('Sales report #Work', ['work', 'q4'])).toBe('Sales report #Work #q4')
    expect(withTags('Sales report #work #q4', ['work', 'q4'])).toBe('Sales report #work #q4')
    expect(withTags('Sales report', [])).toBe('Sales report')
  })
})

describe('a chat name as it is shown', () => {
  it('has no tags: they are for filtering, not for reading', () => {
    expect(displayName('Sales report #work #q4')).toBe('Sales report')
    expect(displayName('#work Sales #q4 report')).toBe('Sales report')
    expect(displayName('Plain name')).toBe('Plain name')
    expect(displayName('Issue #1 and C#')).toBe('Issue #1 and C#')
  })

  it('is the whole name when it is nothing but tags, so that a row is never blank', () => {
    expect(displayName('#work #q4')).toBe('#work #q4')
  })
})

describe('a line of tags at the end of a text', () => {
  it('is told from a line with words, and is taken off for showing (the text is not changed)', () => {
    expect(isTagLine('#a1 #b2')).toBe(true)
    expect(isTagLine('see #a1')).toBe(false)
    expect(isTagLine('')).toBe(false)
    expect(withoutTrailingTagLine('Text.\n\n#work #idea')).toBe('Text.')
    expect(withoutTrailingTagLine('Text.\n\n#work #idea\n\n')).toBe('Text.')
    // only the last line, and only when it is nothing but tags
    expect(withoutTrailingTagLine('Text #work')).toBe('Text #work')
    expect(withoutTrailingTagLine('#work #idea\n\nText.')).toBe('#work #idea\n\nText.')
    expect(withoutTrailingTagLine('#work #idea')).toBe('')
  })
})
