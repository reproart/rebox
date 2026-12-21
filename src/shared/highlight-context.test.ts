import { describe, expect, it } from 'vitest'
import { buildPassages, locateHighlight, markdownToPlain } from './highlight-context'

const text =
  'Alice was beginning to get very tired of sitting by her sister on the bank. The Rabbit ran by. ' +
  'Then the rabbit left, and much later the Rabbit returned with a watch.'

const anchor = (word: string, prefix = '', suffix = '', note?: string) => ({
  text: word,
  prefix,
  suffix,
  ...(note ? { note } : {}),
})

describe('locateHighlight', () => {
  it('finds the words where the surroundings say, among equal ones', () => {
    const last = locateHighlight(text, anchor('Rabbit', 'and much later the ', ' returned with'))
    expect(last && text.slice(last.start, last.end)).toBe('Rabbit')
    expect(last?.start).toBe(text.lastIndexOf('Rabbit'))
    const first = locateHighlight(text, anchor('Rabbit', 'on the bank. The ', ' ran by.'))
    expect(first?.start).toBe(text.indexOf('Rabbit'))
  })

  it('does not mind the spacing, and falls back to the words that match best', () => {
    const spaced = locateHighlight('A  \n volcano   erupts', anchor('volcano erupts'))
    expect(spaced && 'A  \n volcano   erupts'.slice(spaced.start, spaced.end)).toBe('volcano   erupts')
    const changed = locateHighlight(text, anchor('Rabbit', 'something else ', ' entirely'))
    expect(changed).not.toBeNull()
  })

  it('is null when the words are gone', () => {
    expect(locateHighlight(text, anchor('zeppelin'))).toBeNull()
    expect(locateHighlight(text, anchor(''))).toBeNull()
  })
})

describe('buildPassages', () => {
  it('gives each highlight with its surroundings, the highlighted words marked', () => {
    const { passages, lost } = buildPassages(text, [anchor('get very tired', 'beginning to ', ' of sitting')], 20)
    expect(lost).toBe(0)
    expect(passages).toHaveLength(1)
    expect(passages[0].text.startsWith('…')).toBe(true)
    expect(passages[0].text).toContain('was beginning to [[get very tired]] of sitting by')
    expect(passages[0].text.length).toBeLessThan(80)
    expect(passages[0].count).toBe(1)
  })

  it('joins highlights that are near one another into one passage, and keeps those that are far apart', () => {
    const near = buildPassages(text, [anchor('Alice'), anchor('very tired')], 30)
    expect(near.passages).toHaveLength(1)
    expect(near.passages[0].text).toContain('[[Alice]] was beginning to get [[very tired]]')
    expect(near.passages[0].count).toBe(2)
    const far = buildPassages(text, [anchor('Alice'), anchor('a watch', 'returned with ', '.')], 10)
    expect(far.passages).toHaveLength(2)
  })

  it("carries the reader's notes, and counts the highlights whose words are gone", () => {
    const { passages, lost } = buildPassages(
      text,
      [anchor('Rabbit', 'on the bank. The ', ' ran by.', 'who is he?'), anchor('missing')],
      15
    )
    expect(lost).toBe(1)
    expect(passages[0].notes).toEqual([{ text: 'Rabbit', note: 'who is he?' }])
  })
})

describe('markdownToPlain', () => {
  it('takes the marks of Markdown away, links stay as their words', () => {
    expect(markdownToPlain('## Title\n\nA **bold** [link](http://x.y) and `code`.\n\n> quoted\n\n- item')).toBe(
      'Title\n\nA bold link and code.\n\nquoted\n\nitem'
    )
  })
})
