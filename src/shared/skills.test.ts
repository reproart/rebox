import { describe, expect, it } from 'vitest'
import {
  buildScriptInput,
  cleanSkills,
  findScript,
  findSkill,
  mergeSkills,
  normalizeSkillName,
  parseSkillMarkdown,
  SKILL_CONTENT_MAX,
  SKILLS_MAX,
  scriptSignature,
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

describe('scripts of a skill', () => {
  const script = (extra: Record<string, unknown> = {}) => ({
    name: 'Total',
    description: 'adds numbers',
    args: [{ name: 'items', description: 'the numbers', type: 'json' as const, required: true }],
    code: 'input.items.reduce((a, b) => a + b, 0)',
    ...extra,
  })

  it('are kept with the skill, cleaned: names normalized and unique, argument names that are identifiers', () => {
    const [kept] = cleanSkills([
      {
        name: 'Math',
        description: '',
        content: 'text',
        scripts: [
          script({ name: '  Total  ' }),
          script({ name: 'total' }),
          script({ name: 'Empty', code: '  ' }),
          script({
            name: 'Odd',
            args: [
              { name: 'ok_1', description: ' a  b ', type: 'number', required: true },
              { name: '1bad', description: '', type: 'string' },
              { name: 'has space', description: '', type: 'string' },
              { name: 'ok_1', description: 'dup', type: 'string' },
              { name: 'weird', description: '', type: 'xml' as never },
            ],
          }),
        ],
      },
    ])
    expect(kept.scripts?.map((s) => s.name)).toEqual(['Total', 'Odd'])
    expect(kept.scripts?.[1].args).toEqual([
      { name: 'ok_1', description: 'a b', type: 'number', required: true },
      { name: 'weird', description: '', type: 'string' },
    ])
  })

  it('count in the size limits of the skills, and a skill has at most ten', () => {
    const many = Array.from({ length: 15 }, (_, i) => script({ name: `s${i}` }))
    expect(cleanSkills([{ name: 'A', description: '', content: 't', scripts: many }])[0].scripts).toHaveLength(10)
    const big = {
      name: 'B',
      description: '',
      content: 'x'.repeat(19_000),
      scripts: [script({ code: 'y'.repeat(19_000) })],
    }
    const skills = Array.from({ length: 5 }, (_, i) => ({ ...big, name: `B${i}` }))
    expect(cleanSkills(skills).length).toBeLessThan(5)
  })

  it('are marked in the list the model sees, and have a signature', () => {
    const skills = [{ name: 'Math', description: 'numbers', content: 't', scripts: [script()] }]
    expect(skillsListText(skills)).toBe('- Math: numbers [has scripts]')
    expect(scriptSignature(script())).toBe('Total(items: json)')
    expect(scriptSignature(script({ args: [{ name: 'n', description: '', type: 'number' }] }))).toBe(
      'Total(n?: number)'
    )
    expect(findScript(skills[0], ' total ')?.name).toBe('Total')
  })
})

describe('the input of a script from what the model passed', () => {
  const sc = {
    name: 'calc',
    description: '',
    code: '1',
    args: [
      { name: 'text', description: '', type: 'string' as const, required: true },
      { name: 'n', description: '', type: 'number' as const },
      { name: 'flag', description: '', type: 'boolean' as const },
      { name: 'data', description: '', type: 'json' as const },
    ],
  }

  it('keeps the declared arguments in their types and drops the rest', () => {
    expect(buildScriptInput(sc, { text: 'hi', n: '12', flag: 'true', data: '{"a":[1]}', extra: 'x' })).toEqual({
      input: { text: 'hi', n: 12, flag: true, data: { a: [1] } },
    })
    expect(buildScriptInput(sc, { text: 5, data: { a: 1 } })).toEqual({ input: { text: '5', data: { a: 1 } } })
  })

  it('says what is wrong, so that the model can correct it', () => {
    expect(buildScriptInput(sc, {})).toEqual({
      error: 'Missing argument "text" (string). Usage: calc(text: string, n?: number, flag?: boolean, data?: json)',
    })
    expect(buildScriptInput(sc, { text: 'a', n: 'many' })).toMatchObject({
      error: expect.stringContaining('must be a number'),
    })
    expect(buildScriptInput(sc, { text: 'a', flag: 'maybe' })).toMatchObject({
      error: expect.stringContaining('true or false'),
    })
    expect(buildScriptInput(sc, { text: 'a', data: '{oops' })).toMatchObject({
      error: expect.stringContaining('valid JSON'),
    })
  })

  it('passes nothing for a script with no arguments', () => {
    expect(buildScriptInput({ name: 'x', description: '', code: '1' }, { anything: 1 })).toEqual({ input: {} })
    expect(buildScriptInput({ name: 'x', description: '', code: '1' }, undefined)).toEqual({ input: {} })
  })
})
