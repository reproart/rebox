import { describe, expect, it } from 'vitest'
import { answerFileName, markdownFileContent } from './answer-file'

describe('answerFileName', () => {
  it('takes the first heading, wherever it is', () => {
    expect(answerFileName('Вот план.\n\n## Передача проекта\n\nтекст')).toBe('Передача проекта.md')
    expect(answerFileName('# Title with **bold** and `code`')).toBe('Title with bold and code.md')
  })

  it('takes the first line of text without a heading, without Markdown marks', () => {
    expect(answerFileName('Соберу свежие новости: вот они.\n\n- один\n- два')).toBe(
      'Соберу свежие новости вот они..md'.replace('..md', '.md')
    )
    expect(answerFileName('> **Важно:** прочитайте [это](https://x.y/z) сегодня')).toBe(
      'Важно прочитайте это сегодня.md'
    )
    expect(answerFileName('\n\n---\n\n* first item\n')).toBe('first item.md')
  })

  it('removes what a file name may not hold', () => {
    expect(answerFileName('# a/b\\c:d*e?f"g<h>i|j')).toBe('a b c de f g h i j.md')
    expect(answerFileName('# ends with dots...  ')).toBe('ends with dots.md')
  })

  it('shortens a long line at a word', () => {
    const name = answerFileName(`# ${'слово '.repeat(30)}`)
    expect(name.length).toBeLessThanOrEqual(63)
    expect(name.endsWith('слово.md')).toBe(true)
    const noSpaces = answerFileName(`# ${'x'.repeat(200)}`)
    expect(noSpaces).toBe(`${'x'.repeat(60)}.md`)
  })

  it('falls back to "answer", and avoids the names Windows keeps', () => {
    expect(answerFileName('')).toBe('answer.md')
    expect(answerFileName('***\n---')).toBe('answer.md')
    expect(answerFileName('# CON')).toBe('_CON.md')
    expect(answerFileName('# lpt1')).toBe('_lpt1.md')
  })
})

describe('markdownFileContent', () => {
  it('ends with exactly one newline', () => {
    expect(markdownFileContent('text\n\n\n')).toBe('text\n')
    expect(markdownFileContent('text')).toBe('text\n')
  })
})
