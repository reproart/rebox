// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { openEpub } from './epub'
import { readChapter, searchPassages } from './search-index'
import { makeZip } from './test-epub'

const para = (text: string, n: number) =>
  Array.from({ length: n }, (_, i) => `<p>${text} Sentence number ${i + 1} adds more words to the paragraph.</p>`).join(
    ''
  )

async function book() {
  return openEpub(
    makeZip({
      mimetype: 'x',
      'META-INF/container.xml': '<container><rootfiles><rootfile full-path="b.opf"/></rootfiles></container>',
      'b.opf':
        '<package><metadata><title>Mixed</title></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/><itemref idref="c"/></spine></package>',
      'a.xhtml': `<html><body><h1>Volcanoes</h1>${para('A volcano erupts when magma rises through the crust and lava flows down the slopes.', 30)}</body></html>`,
      'b.xhtml': `<html><body><h1>Oceans</h1>${para('Tides rise and fall because the moon pulls on the water of the deep ocean.', 30)}</body></html>`,
      'c.xhtml': '<html><body><h1>Short</h1><p>One short paragraph about gardens.</p></body></html>',
    })
  )
}

describe('searchPassages', () => {
  it('finds the part of the book for a question, by words, with the chapter it is in', async () => {
    const b = await book()
    const { passages, mode } = await searchPassages(b, 'how does magma erupt', 3, null)
    expect(mode).toBe('words')
    expect(passages.length).toBeGreaterThan(0)
    expect(passages[0]).toMatchObject({ chapter: 0, chapterTitle: 'Volcanoes', matchedBy: 'words' })
    expect(passages[0].text).toContain('magma')
    expect(passages[0].text.length).toBeLessThan(4200)
  })

  it('finds a short chapter whole, and nothing for words the book does not have', async () => {
    const b = await book()
    const garden = await searchPassages(b, 'gardens', 3, null)
    expect(garden.passages[0]).toMatchObject({ chapter: 2 })
    expect(garden.passages[0].text).toContain('One short paragraph about gardens')
    expect((await searchPassages(b, 'zeppelin', 3, null)).passages).toEqual([])
    expect((await searchPassages(b, '  ', 3, null)).passages).toEqual([])
  })

  it('compares the meaning too when the embedding model is there', async () => {
    const b = await book()
    // a toy model: a vector that tells the water words from the fire words
    const encode = (text: string) => {
      const t = text.toLowerCase()
      return new Float32Array([/(volcano|magma|lava)/.test(t) ? 1 : 0, /(tide|moon|ocean|water)/.test(t) ? 1 : 0])
    }
    const { passages, mode } = await searchPassages(b, 'the moon and the tide', 2, encode)
    expect(mode).toBe('meaning')
    expect(passages[0].chapter).toBe(1)
  })
})

describe('readChapter', () => {
  it('reads a chapter in parts, each ending at a line when it can, and says where the next begins', async () => {
    const b = await book()
    const first = await readChapter(b, 1, 0, 1000)
    expect(first.title).toBe('Oceans')
    expect(first.text.length).toBeLessThanOrEqual(1000)
    expect(first.nextOffset).toBeGreaterThan(500)
    expect(first.total).toBeGreaterThan(2000)
    const second = await readChapter(b, 1, first.nextOffset as number, 1000)
    expect(second.offset).toBe(first.nextOffset)
    expect(second.text.startsWith(first.text.slice(-10))).toBe(false)
    // the whole chapter, in the end
    let text = first.text
    let next = first.nextOffset
    while (next !== undefined) {
      const part = await readChapter(b, 1, next, 1000)
      text += `\n${part.text}`
      next = part.nextOffset
    }
    expect(text.replace(/\s+/g, ' ').length).toBeGreaterThan(first.total * 0.95)
  })

  it('has no next part for a short chapter, and stays inside the text', async () => {
    const b = await book()
    const short = await readChapter(b, 2, 0, 6000)
    expect(short.nextOffset).toBeUndefined()
    expect(short.text).toContain('gardens')
    expect((await readChapter(b, 2, 99999, 100)).text).toBe('')
  })
})
