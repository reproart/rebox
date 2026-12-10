import { describe, expect, it } from 'vitest'
import { hasDataTools } from '../tool-kinds'
import { getSkillsToolSet } from './skills'

const skills = [
  { name: 'Report style', description: 'how to format a report', content: '# Rules\n1. Headings first.' },
  { name: 'Glossary', description: '', content: 'MRR: monthly recurring revenue.' },
]

// biome-ignore lint/suspicious/noExplicitAny: the tool's execute signature is generic
const run = (t: any, input: unknown) => t.execute(input, { toolCallId: 't', messages: [] })

describe('skills offered to the model', () => {
  it('are nothing when there are none', () => {
    expect(getSkillsToolSet([])).toBeNull()
  })

  it('go into the request as a list of names and what they are for, not as texts', () => {
    const set = getSkillsToolSet(skills)
    expect(set?.description).toContain('- Report style: how to format a report')
    expect(set?.description).toContain('- Glossary')
    expect(set?.description).toContain('load_skill')
    expect(set?.description).not.toContain('Headings first')
  })

  it('are loaded by name with their full text, whatever the case', async () => {
    const set = getSkillsToolSet(skills)
    expect(await run(set?.tools.load_skill, { name: 'Report style' })).toBe(
      '# Skill: Report style\n\n# Rules\n1. Headings first.'
    )
    expect(await run(set?.tools.load_skill, { name: 'glossary' })).toContain('monthly recurring revenue')
  })

  it('say what is available for a name that is not there', async () => {
    const set = getSkillsToolSet(skills)
    expect(await run(set?.tools.load_skill, { name: 'Nope' })).toBe('No such skill. Available: Report style, Glossary.')
  })

  it("count as the copilot's own instructions, not as outside data", () => {
    expect(hasDataTools(['load_skill'])).toBe(false)
    expect(hasDataTools(['load_skill', 'web_search'])).toBe(true)
  })
})
