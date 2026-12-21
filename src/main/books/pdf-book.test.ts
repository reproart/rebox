// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { renderChapter, searchBook } from './chapter-html'
import { openPdfBook, plainText, splitPdf } from './pdf-book'
import { readChapter } from './search-index'

const page = (n: number, body: string) => `[page ${n}]\n\n${body}`

describe('splitPdf', () => {
  it('cuts the chapters at the headings of the highest level that gives three or more, with a front part before the first', () => {
    const md = [
      page(1, 'Title page text.'),
      page(2, '# One\n\nFirst chapter text.\n\n## A part\n\nMore of one.'),
      page(3, '# Two\n\nSecond chapter text.'),
      page(4, '# Three\n\nThird chapter text.'),
    ].join('\n\n')
    const { chapters, toc } = splitPdf(md)
    expect(chapters.map((c) => c.title)).toEqual(['Start', 'One', 'Two', 'Three'])
    expect(chapters[1].markdown).toContain('A part')
    expect(chapters[1].markdown).not.toContain('Second chapter')
    expect(toc).toEqual([
      { level: 1, title: 'One', chapter: 1 },
      { level: 2, title: 'A part', chapter: 1, frag: 'h:A part' },
      { level: 1, title: 'Two', chapter: 2 },
      { level: 1, title: 'Three', chapter: 3 },
    ])
  })

  it('goes down to level 2 when level 1 gives fewer than three, and ignores # inside code', () => {
    const md = '# Book\n\n## A\n\ntext\n\n## B\n\n```\n# not a heading\n```\n\n## C\n\nend'
    const { chapters } = splitPdf(md)
    expect(chapters.map((c) => c.title)).toEqual(['Book', 'A', 'B', 'C'])
    expect(chapters[2].markdown).toContain('# not a heading')
  })

  it('makes groups of ten pages when there are no headings to cut at, and one chapter for a short text', () => {
    const many = Array.from({ length: 25 }, (_, i) => page(i + 1, `Text of page ${i + 1}.`)).join('\n\n')
    const { chapters } = splitPdf(many)
    expect(chapters.map((c) => c.title)).toEqual(['Pages 1–10', 'Pages 11–20', 'Pages 21–25'])
    expect(chapters[1].markdown).toContain('Text of page 11.')
    expect(chapters[1].markdown).not.toContain('Text of page 21.')
    expect(splitPdf(page(1, 'Short.')).chapters.map((c) => c.title)).toEqual(['Text'])
  })

  it('cuts a very long chapter at page marks', () => {
    const long = `# Only\n\n${Array.from({ length: 40 }, (_, i) => page(i + 1, 'word '.repeat(1000))).join('\n\n')}`
    const md = `${long}\n\n# Two\n\nx\n\n# Three\n\ny`
    const { chapters } = splitPdf(md)
    const only = chapters.filter((c) => c.title.startsWith('Only'))
    expect(only.length).toBeGreaterThan(1)
    expect(only[1].title).toBe('Only (2)')
    expect(only.every((c) => c.markdown.length < 100_000)).toBe(true)
  })
})

describe('plainText', () => {
  it('takes the marks of Markdown away and keeps the page marks', () => {
    expect(plainText('[page 2]\n\n## Heading\n\nA *bold* word.\n\n| a | b |\n| --- | ---: |\n| 1 | 2 |')).toBe(
      '[page 2]\nHeading\nA bold word.\n a b \n 1 2'
    )
  })
})

describe('openPdfBook', () => {
  it('opens a text PDF as a book whose chapter is Markdown, searchable, with the page marks in its text', async () => {
    const book = await openPdfBook('src/main/pdf/fixtures/prose-text.pdf', 'prose-text')
    expect(book.info.drm).toBe(false)
    expect(book.info.chapters.length).toBeGreaterThanOrEqual(1)
    const chapter = await renderChapter(book, 0)
    expect(chapter.html).toBe('')
    expect(chapter.markdown).toContain('juliet')
    expect((await searchBook(book, 'juliet', 3)).length).toBeGreaterThan(0)
    const read = await readChapter(book, 0, 0, 500)
    expect(read.text).toContain('[page 1]')
  })

  it('is refused with a clear message when the file is not a PDF', async () => {
    await expect(openPdfBook('src/main/books/epub.ts', 'x')).rejects.toThrow()
  })
})
