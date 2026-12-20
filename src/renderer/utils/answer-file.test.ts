import { describe, expect, it } from 'vitest'
import { answerFileName, answerLatinBase, embedLibraryPictures, markdownFileContent } from './answer-file'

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

describe('pictures of a library in a saved answer', () => {
  const read = async (src: string) =>
    src.includes('gone') ? { error: 'not found' } : { type: 'image/png', base64: 'QUJD' }

  it('go into the file as data, the rest of the text is untouched', async () => {
    const text = 'Intro\n\n![Heart](rebox-zim://b/I/heart.png)\n\nSee ![web](https://example.com/a.png) too.'
    expect(await embedLibraryPictures(text, read)).toBe(
      'Intro\n\n![Heart](data:image/png;base64,QUJD)\n\nSee ![web](https://example.com/a.png) too.'
    )
  })

  it('become their caption when they cannot be read, and are read once each', async () => {
    let calls = 0
    const counting = async (src: string) => {
      calls++
      return read(src)
    }
    const text = '![One](rebox-zim://b/I/a.png) ![Gone](rebox-zim://b/I/gone.png) ![Again](rebox-zim://b/I/a.png)'
    expect(await embedLibraryPictures(text, counting)).toBe(
      '![One](data:image/png;base64,QUJD) *Gone* ![Again](data:image/png;base64,QUJD)'
    )
    expect(calls).toBe(2)
  })

  it('leaves a text without such pictures as it is', async () => {
    expect(await embedLibraryPictures('plain ![w](https://x.y/z.png)', read)).toBe('plain ![w](https://x.y/z.png)')
  })
})

describe('answerLatinBase', () => {
  const now = new Date(2026, 11, 21, 14, 5)

  it('writes the title of the answer in Latin letters', () => {
    expect(answerLatinBase('Вот план.\n\n## Передача проекта\n\nтекст', now)).toBe('peredacha-proekta')
    expect(answerLatinBase('# How to cook **borscht**', now)).toBe('how-to-cook-borscht')
  })

  it('falls back to the date when nothing of the title can be written in Latin, or Windows keeps the name', () => {
    expect(answerLatinBase('# 北京和上海', now)).toBe('answer-20261221-1405')
    expect(answerLatinBase('', now)).toBe('answer')
    expect(answerLatinBase('# Con', now)).toBe('answer-20261221-1405')
  })
})
