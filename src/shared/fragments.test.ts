import { describe, expect, it } from 'vitest'
import { countTasks, filterPrompts, fragmentKind, promptOf, promptText, toggleTaskLine } from './fragments'

describe('fragmentKind', () => {
  it('is told by the text alone', () => {
    expect(fragmentKind('Ask the electrician #home')).toBe('note')
    expect(fragmentKind('Plan\n- [ ] tiles\n- [x] walls')).toBe('todo')
    expect(fragmentKind('Check the estimate. #prompt')).toBe('prompt')
    expect(fragmentKind('Проверь смету #Промпт')).toBe('prompt')
    // a prompt may hold a list to be filled in
    expect(fragmentKind('- [ ] step\n#prompt')).toBe('prompt')
  })

  it('does not take code or a plain bracket for something to do', () => {
    expect(fragmentKind('```\n- [ ] in code\n```')).toBe('note')
    expect(fragmentKind('- [link](https://a.b)\n- [ ]nospace\narr[ ] x')).toBe('note')
  })
})

describe('to-do lists', () => {
  const list = '# Home\n\n- [ ] tiles\n  * [X] measure\n1. [ ] call\n> - [ ] quoted\n\n~~~\n- [ ] code\n~~~'

  it('are counted', () => {
    expect(countTasks(list)).toEqual({ total: 4, done: 1 })
  })

  it('are ticked and cleared by line, and nothing else changes', () => {
    expect(toggleTaskLine(list, 3)).toBe(list.replace('- [ ] tiles', '- [x] tiles'))
    expect(toggleTaskLine(list, 4)).toBe(list.replace('[X] measure', '[ ] measure'))
    expect(toggleTaskLine(list, 6)).toBe(list.replace('> - [ ]', '> - [x]'))
    expect(toggleTaskLine(toggleTaskLine(list, 5) as string, 5)).toBe(list)
  })

  it('refuse a line without a box: the text on the screen was another one', () => {
    expect(toggleTaskLine(list, 1)).toBeNull()
    expect(toggleTaskLine(list, 99)).toBeNull()
  })

  it('keep the line ends of a file from Windows', () => {
    expect(toggleTaskLine('- [ ] a\r\n- [ ] b\r\n', 2)).toBe('- [ ] a\r\n- [x] b\r\n')
  })
})

describe('promptText', () => {
  it('leaves out the tags at the end and the heading that names it', () => {
    expect(promptText('# Check an estimate\n\nAdd up the lines.\nAnswer as a table.\n\n#prompt #home')).toBe(
      'Add up the lines.\nAnswer as a table.'
    )
  })

  it('takes out #prompt inside the text, and keeps other tags there and in code', () => {
    expect(promptText('Translate this #prompt')).toBe('Translate this')
    expect(promptText('Sort by #topic.\n#prompt')).toBe('Sort by #topic.')
  })

  it('is the heading when there is nothing else', () => {
    expect(promptText('## Say it shorter\n#prompt')).toBe('Say it shorter')
  })
})

describe('filterPrompts', () => {
  it('finds by name, those that begin with it first', () => {
    const prompts = ['Re-check the plan', 'Check the estimate', 'Translate'].map((n, i) =>
      promptOf(String(i), `# ${n}\ntext`)
    )
    expect(filterPrompts(prompts, 'check').map((p) => p.name)).toEqual(['Check the estimate', 'Re-check the plan'])
    expect(filterPrompts(prompts, '')).toHaveLength(3)
    expect(prompts[2]).toMatchObject({ name: 'Translate', detail: 'text' })
  })
})
