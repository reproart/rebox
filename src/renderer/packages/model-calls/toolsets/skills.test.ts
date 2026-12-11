import { describe, expect, it, vi } from 'vitest'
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

describe('skills with scripts', () => {
  const math = {
    name: 'Math',
    description: 'exact numbers',
    content: 'Use the scripts.',
    scripts: [
      {
        name: 'total',
        description: 'adds the numbers',
        args: [{ name: 'items', description: 'the numbers', type: 'json' as const, required: true }],
        code: 'input.items.reduce((a, b) => a + b, 0)',
      },
    ],
  }
  const runner = async (code: string, input: string) =>
    code.includes('reduce')
      ? { result: `Result:\n${JSON.parse(input).items.reduce((a: number, b: number) => a + b, 0)}` }
      : { error: 'bad' }

  it('mark the skill in the list and show the scripts when it is loaded', async () => {
    const set = getSkillsToolSet([math, ...skills], { sandbox: runner })
    expect(set?.description).toContain('- Math: exact numbers [has scripts]')
    const loaded = await run(set?.tools.load_skill, { name: 'Math' })
    expect(loaded).toContain('Use the scripts.')
    expect(loaded).toContain('## Scripts of this skill')
    expect(loaded).toContain('- total(items: json): adds the numbers')
    expect(loaded).toContain('items (json, required): the numbers')
  })

  it('give run_skill_script, which runs a script with its arguments and returns the result', async () => {
    const set = getSkillsToolSet([math, ...skills], { sandbox: runner })
    expect(Object.keys(set?.tools ?? {}).sort()).toEqual(['load_skill', 'run_skill_script'])
    const res = await run(set?.tools.run_skill_script, { skill: 'Math', script: 'Total', args: { items: [1, 2, 3] } })
    expect(res).toEqual({ result: 'Result:\n6' })
  })

  it('tell the model what is wrong with a call: unknown script, missing argument, error of the script', async () => {
    const set = getSkillsToolSet([math], { sandbox: runner })
    const unknown = await run(set?.tools.run_skill_script, { skill: 'Math', script: 'nope' })
    expect(unknown.error).toContain('total(items: json)')
    const missing = await run(set?.tools.run_skill_script, { skill: 'Math', script: 'total', args: {} })
    expect(missing.error).toContain('Missing argument "items"')
    const failing = getSkillsToolSet([{ ...math, scripts: [{ ...math.scripts[0], code: 'x' }] }], { sandbox: runner })
    expect(await run(failing?.tools.run_skill_script, { skill: 'Math', script: 'total', args: { items: [] } })).toEqual(
      { error: 'bad' }
    )
  })

  it('are not offered without a place to run them (the web version): no tool, no mark', () => {
    const set = getSkillsToolSet([math])
    expect(Object.keys(set?.tools ?? {})).toEqual(['load_skill'])
    expect(set?.description).not.toContain('[has scripts]')
  })

  it('give no run_skill_script when no skill has scripts', () => {
    expect(Object.keys(getSkillsToolSet(skills, { sandbox: runner })?.tools ?? {})).toEqual(['load_skill'])
  })

  it("count as the copilot's own tools, not as outside data", () => {
    expect(hasDataTools(['run_skill_script', 'load_skill'])).toBe(false)
  })
})

describe('system scripts of a skill', () => {
  const analyst = {
    name: 'Files',
    description: 'work on files',
    content: 'Use the scripts.',
    scripts: [
      {
        name: 'summarize',
        description: 'counts rows',
        runtime: 'python' as const,
        workdir: 'folder' as const,
        args: [
          { name: 'path', description: 'the file', type: 'string' as const, required: true },
          { name: 'limit', description: '', type: 'number' as const },
        ],
        code: 'print(1)',
      },
      {
        name: 'add',
        description: 'adds',
        code: 'input.a + input.b',
        args: [
          { name: 'a', description: '', type: 'number' as const },
          { name: 'b', description: '', type: 'number' as const },
        ],
      },
    ],
  }
  const sandbox = vi.fn(async () => ({ result: 'Result:\n3' }))
  const system = vi.fn(async () => ({ result: 'Exit code: 0\n\n3 rows' }))

  it("are marked as running on the user's computer when the skill is loaded, with the warning that the user is asked first", async () => {
    const set = getSkillsToolSet([analyst], { sandbox, system })
    const loaded = await run(set?.tools.load_skill, { name: 'Files' })
    expect(loaded).toContain("summarize(path: string, limit?: number) [runs on the user's computer: python]")
    expect(loaded).toContain('add(a?: number, b?: number)')
    expect(loaded).toContain('the user is shown it and asked first')
    expect(loaded).toContain('Prefer a sandbox script')
  })

  it('run through the system runner with the arguments in order, as JSON on stdin, and the source named', async () => {
    const set = getSkillsToolSet([analyst], { sandbox, system }, 'Accountant')
    const res = await run(set?.tools.run_skill_script, {
      skill: 'Files',
      script: 'summarize',
      args: { path: 'a b.csv', limit: '5' },
    })
    expect(res).toEqual({ result: 'Exit code: 0\n\n3 rows' })
    expect(system).toHaveBeenCalledWith({
      copilot: 'Accountant',
      skill: 'Files',
      script: 'summarize',
      runtime: 'python',
      code: 'print(1)',
      argv: ['a b.csv', '5'],
      stdin: JSON.stringify({ path: 'a b.csv', limit: 5 }),
      workdir: 'folder',
    })
    expect(sandbox).not.toHaveBeenCalled()
  })

  it('keep a sandbox script in the sandbox even in a skill that has system scripts', async () => {
    const set = getSkillsToolSet([analyst], { sandbox, system })
    await run(set?.tools.run_skill_script, { skill: 'Files', script: 'add', args: { a: 1, b: 2 } })
    expect(sandbox).toHaveBeenCalledWith('input.a + input.b', '{"a":1,"b":2}')
  })

  it('are not offered where nothing can ask the user: no tool for them, no mention in the list', async () => {
    const set = getSkillsToolSet([analyst], { sandbox })
    expect(set?.description).toContain('- Files: work on files [has scripts]')
    const loaded = await run(set?.tools.load_skill, { name: 'Files' })
    expect(loaded).not.toContain('summarize')
    expect(loaded).toContain('add(')
    const none = getSkillsToolSet([{ ...analyst, scripts: [analyst.scripts[0]] }], { sandbox })
    expect(Object.keys(none?.tools ?? {})).toEqual(['load_skill'])
    expect(none?.description).not.toContain('[has scripts]')
  })

  it('pass an error of the runner back to the model, as when the user says no', async () => {
    const denied = vi.fn(async () => ({ error: 'The user did not allow this script to run. Do not try it again.' }))
    const set = getSkillsToolSet([analyst], { system: denied })
    expect(
      await run(set?.tools.run_skill_script, { skill: 'Files', script: 'summarize', args: { path: 'x' } })
    ).toEqual({
      error: 'The user did not allow this script to run. Do not try it again.',
    })
  })
})
