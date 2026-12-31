import { describe, expect, it } from 'vitest'
import { createMessage } from './types'
import { getMessageText } from './utils/message'
import {
  addTask,
  parseProject,
  projectPrompt,
  projectText,
  toggleProjectTask,
  withoutProjectTag,
  withSystemText,
} from './projects'

const HOME = `# Home

Finish the bathroom **by March**.

## Instructions
We measure in centimetres.
- answer briefly

## To do
- [ ] choose the tiles
  - [ ] compare prices
- [x] measure the walls

#project #home`

describe('parseProject', () => {
  it('reads the name, the goal, the instructions and the list out of the text', () => {
    expect(parseProject(HOME)).toEqual({
      tag: 'home',
      name: 'Home',
      goal: 'Finish the bathroom by March.',
      instructions: 'We measure in centimetres.\n- answer briefly',
      tasks: [
        { line: 10, text: 'choose the tiles', done: false, nested: false },
        { line: 11, text: 'compare prices', done: false, nested: true },
        { line: 12, text: 'measure the walls', done: true, nested: false },
      ],
    })
  })

  it('needs #project and a tag of its own', () => {
    expect(parseProject('Notes #home')).toBeNull()
    expect(parseProject('Notes #project')).toBeNull()
    expect(parseProject('```\n#project #home\n```')).toBeNull()
    expect(parseProject('#проект #дача')).toMatchObject({ tag: 'дача', name: 'Дача', goal: '', tasks: [] })
  })

  it('does not take code for the list', () => {
    expect(parseProject('#project #xx\n```\n- [ ] no\n```')?.tasks).toEqual([])
  })

  it('reads its own template', () => {
    const text = projectText('дача', { instructions: 'Указания для модели', todo: 'Дела', project: 'project' })
    expect(parseProject(text)).toEqual({ tag: 'дача', name: 'Дача', goal: '', instructions: '', tasks: [] })
  })
})

describe('addTask', () => {
  it('goes after the last one of the list, with what is under that one', () => {
    expect(addTask(HOME, 'call  the\nelectrician')).toBe(
      HOME.replace('- [x] measure the walls', '- [x] measure the walls\n- [ ] call the electrician')
    )
    expect(addTask('#project #xx\n- [ ] a\n  - [ ] b', 'c')).toBe('#project #xx\n- [ ] a\n  - [ ] b\n- [ ] c')
  })

  it('goes under the heading of an empty list, or before the tags', () => {
    const text = projectText('xx', { instructions: 'Instructions', todo: 'To do', project: 'project' })
    const one = addTask(text, 'first')
    expect(one).toBe('# Xx\n\n## Instructions\n\n## To do\n\n- [ ] first\n\n#project #xx')
    expect(parseProject(addTask(one, 'second'))?.tasks.map((t) => t.text)).toEqual(['first', 'second'])
    expect(addTask('A goal\n\n#project #xx', 'one')).toBe('A goal\n\n- [ ] one\n\n#project #xx')
  })
})

describe('toggleProjectTask', () => {
  it('ticks the task that was on the screen, and nothing when the text has changed', () => {
    const task = parseProject(HOME)!.tasks[0]
    expect(toggleProjectTask(HOME, task)).toBe(HOME.replace('[ ] choose', '[x] choose'))
    expect(toggleProjectTask(`new line\n${HOME}`, task)).toBeNull()
    expect(toggleProjectTask(HOME.replace('choose the tiles', 'something else'), task)).toBeNull()
  })
})

describe('the rest', () => {
  it('stops being a project and stays a fragment', () => {
    const text = withoutProjectTag(HOME)
    expect(text.endsWith('\n\n#home')).toBe(true)
    expect(parseProject(text)).toBeNull()
  })

  it('tells a new chat the goal and the instructions, and not the list', () => {
    const prompt = projectPrompt(parseProject(HOME)!)
    expect(prompt).toBe(
      '## Project: Home\nGoal: Finish the bathroom by March.\nWe measure in centimetres.\n- answer briefly'
    )
    expect(projectPrompt({ name: 'X', goal: '', instructions: '' })).toBe('')
  })

  it('goes after the prompt the chat has, or is the prompt', () => {
    const own = createMessage('system', 'Be brief.')
    const both = withSystemText([own], 'Goal: X')
    expect(both).toHaveLength(1)
    expect(getMessageText(both[0])).toMatch(/^Be brief\.\n+Goal: X$/)
    // the prompt of the page the chat was begun on stays as it was
    expect(getMessageText(own)).toBe('Be brief.')
    expect(withSystemText([], 'Goal: X').map((m) => [m.role, getMessageText(m)])).toEqual([['system', 'Goal: X']])
    expect(withSystemText([own], '')).toEqual([own])
  })
})
