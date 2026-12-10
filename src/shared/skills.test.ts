import { describe, expect, it } from 'vitest'
import {
  cleanSkills,
  findSkill,
  mergeSkills,
  normalizeSkillName,
  parseSkillMarkdown,
  SKILL_CONTENT_MAX,
  SKILLS_MAX,
  skillsListText,
} from './skills'

const skill = (name: string, content = 'Do the thing.', description = 'for things') => ({ name, description, content })

describe('keeping skills', () => {
  it('normalizes names, drops empty and duplicate ones (ignoring case) and trims the texts', () => {
    const out = cleanSkills([
      skill('  Report \n style  ', '  text  ', '  for\n reports '),
      skill('report STYLE', 'a duplicate'),
      skill('', 'no name'),
      skill('no content', '   '),
    ])
    expect(out).toEqual([{ name: 'Report style', description: 'for reports', content: 'text' }])
  })

  it('cuts at the limits: the length of a text, the number of skills and the total', () => {
    expect(cleanSkills([skill('a', 'x'.repeat(SKILL_CONTENT_MAX + 500))])[0].content).toHaveLength(SKILL_CONTENT_MAX)
    const many = Array.from({ length: SKILLS_MAX + 10 }, (_, i) => skill(`s${i}`))
    expect(cleanSkills(many)).toHaveLength(SKILLS_MAX)
    const big = Array.from({ length: 10 }, (_, i) => skill(`b${i}`, 'y'.repeat(SKILL_CONTENT_MAX)))
    expect(cleanSkills(big).length).toBeLessThan(10)
    expect(cleanSkills(undefined)).toEqual([])
  })

  it('has a name without control characters and of at most 64 characters', () => {
    expect(normalizeSkillName('a\u0000b\tc')).toBe('a b c')
    expect(normalizeSkillName('x'.repeat(200))).toHaveLength(64)
  })
})

describe('the skills of a chat and of a call', () => {
  it('are one list in which the call wins for the same name', () => {
    const merged = mergeSkills([skill('Style', 'chat'), skill('Glossary')], [skill('style', 'call')])
    expect(merged.map((s) => [s.name, s.content])).toEqual([
      ['style', 'call'],
      ['Glossary', 'Do the thing.'],
    ])
    expect(mergeSkills(undefined, undefined)).toEqual([])
  })

  it('are found by name ignoring case and spaces, and listed with what they are for', () => {
    const list = [skill('Report style', 'x', 'how to format a report'), skill('Glossary', 'y', '')]
    expect(findSkill(list, '  report   STYLE ')?.content).toBe('x')
    expect(findSkill(list, 'nope')).toBeUndefined()
    expect(skillsListText(list)).toBe('- Report style: how to format a report\n- Glossary')
  })
})

describe('a skill from a Markdown file', () => {
  it('reads a SKILL.md header', () => {
    const text = `---\nname: pdf-report\ndescription: "Build a PDF report from data"\n---\n\n# Steps\n1. Do this.\n`
    expect(parseSkillMarkdown(text, 'SKILL.md')).toEqual({
      name: 'pdf-report',
      description: 'Build a PDF report from data',
      content: '# Steps\n1. Do this.',
    })
  })

  it('reads a description in a folded block', () => {
    const text = `---\nname: review\ndescription: >\n  Review code for bugs\n  and style.\nlicense: MIT\n---\nBody here.`
    expect(parseSkillMarkdown(text)).toMatchObject({ name: 'review', description: 'Review code for bugs and style.' })
  })

  it('takes the name from the heading or the file, and the description from the first paragraph', () => {
    expect(parseSkillMarkdown('# Style guide\n\nShort sentences. No jargon.\n\nMore.', 'x.md')).toEqual({
      name: 'Style guide',
      description: 'Short sentences. No jargon.',
      content: '# Style guide\n\nShort sentences. No jargon.\n\nMore.',
    })
    expect(parseSkillMarkdown('Just text without a heading.', 'meeting-notes.md')).toMatchObject({
      name: 'meeting notes',
      description: 'Just text without a heading.',
    })
  })

  it('takes the name of a document from its file name without the extension, whatever it is', () => {
    expect(parseSkillMarkdown('Some text.', 'Contract_terms-2026.pdf')?.name).toBe('Contract terms 2026')
    expect(parseSkillMarkdown('Some text.', 'C:\\docs\\price list.docx')?.name).toBe('price list')
  })

  it('gives nothing for an empty file or one that has no name at all', () => {
    expect(parseSkillMarkdown('', 'a.md')).toBeNull()
    expect(parseSkillMarkdown('---\nname: x\n---\n', 'a.md')).toBeNull()
    expect(parseSkillMarkdown('text with no name', 'SKILL.md')).toBeNull()
  })

  it('handles Windows line breaks and a byte order mark', () => {
    expect(parseSkillMarkdown('﻿---\r\nname: crlf\r\ndescription: d\r\n---\r\nbody\r\n')).toEqual({
      name: 'crlf',
      description: 'd',
      content: 'body',
    })
  })
})
