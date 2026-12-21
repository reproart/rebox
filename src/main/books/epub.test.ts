// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { renderChapter, searchBook } from './chapter-html'
import { openEpub } from './epub'
import { epub2, epub3, makeZip, PIXEL } from './test-epub'

describe('openEpub', () => {
  it('reads the details, the chapters and the nested contents of an EPUB 3 book', async () => {
    const book = await openEpub(epub3())
    const { info } = book
    expect(info).toMatchObject({ title: 'The Test Book', author: 'A. Writer', language: 'en', drm: false })
    expect(info.chapters.map((c) => c.title)).toEqual(['Chapter One', 'Chapter Two'])
    expect(info.chapters[0].chars).toBeGreaterThan(50)
    expect(info.toc).toEqual([
      { level: 1, title: 'Chapter One', chapter: 0 },
      { level: 2, title: 'A part of one', chapter: 0, frag: 'part' },
      { level: 1, title: 'Chapter Two', chapter: 1 },
    ])
    // the cover is kept as it is in the file (made small where the book is opened), whatever its size
    expect(Buffer.compare(book.coverBytes?.bytes as never, PIXEL as never)).toBe(0)
    expect(book.coverBytes?.type).toBe('image/png')
    expect(info.cover).toBe('')
  })

  it('reads the contents of an EPUB 2 book from its NCX file', async () => {
    const old = await openEpub(epub2())
    const { info } = old
    expect(info.title).toBe('Old Book')
    expect(info.toc).toEqual([
      { level: 1, title: 'First', chapter: 0 },
      { level: 2, title: 'Nested', chapter: 0, frag: 's' },
      { level: 1, title: 'Second', chapter: 1 },
    ])
    expect(old.coverBytes).toBeNull()
  })

  it('makes the chapters the contents when the book has none', async () => {
    const book = await openEpub(
      makeZip({
        mimetype: 'x',
        'META-INF/container.xml': '<container><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>',
        'c.opf':
          '<package><metadata><title>Bare</title></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
        'a.xhtml': '<html><body><h1>Alpha</h1><p>one</p></body></html>',
        'b.xhtml': '<html><body><h2>Beta</h2><p>two</p></body></html>',
      })
    )
    expect(book.info.toc.map((e) => e.title)).toEqual(['Alpha', 'Beta'])
  })

  it('says when a book is protected, and does not read its chapters', async () => {
    const protectedBook = await openEpub(
      epub3({
        'META-INF/encryption.xml':
          '<encryption xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/></enc:EncryptedData></encryption>',
      })
    )
    expect(protectedBook.info.drm).toBe(true)
    expect(protectedBook.info.chapters).toEqual([])
    // an obfuscated font is no protection
    const fonts = await openEpub(
      epub3({
        'META-INF/encryption.xml':
          '<encryption xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/></enc:EncryptedData></encryption>',
      })
    )
    expect(fonts.info.drm).toBe(false)
  })

  it('refuses what is not a book', async () => {
    await expect(openEpub(Buffer.from('not a zip at all'))).rejects.toThrow()
    await expect(openEpub(makeZip({ 'readme.txt': 'hello' }))).rejects.toThrow(/not an EPUB/)
  })
})

describe('renderChapter', () => {
  it('keeps the text and the structure, and nothing that could run or load', async () => {
    const book = await openEpub(epub3())
    const { html } = await renderChapter(book, 0)
    expect(html).toContain('<h1 id="bk-top">Chapter One</h1>')
    expect(html).toContain('First paragraph')
    for (const bad of [
      '<script',
      'alert(1)',
      'onclick',
      'steal',
      'style=',
      '<iframe',
      '<form',
      '<input',
      'evil.example',
      'javascript:',
    ]) {
      expect(html).not.toContain(bad)
    }
    // the picture of the book is read as data, the remote one is not loaded
    expect(html).toContain('<img src="data:image/png;base64,')
    expect(html).toContain('<em>[remote]</em>')
  })

  it('turns the links into places of the book, and links of the web into links to open outside', async () => {
    const book = await openEpub(epub3())
    const { html } = await renderChapter(book, 0)
    expect(html).toContain('<a data-chapter="1" data-frag="end">link to two</a>')
    expect(html).toContain('<a href="http://example.com/x" data-ext="1">a site</a>')
    expect(html).toContain('<a data-frag="part">a place</a>')
    expect(html).toContain('bad') // the text of a link that cannot lead anywhere stays
  })

  it('shows an svg that holds a picture as a picture', async () => {
    const book = await openEpub(epub3())
    const { html } = await renderChapter(book, 1)
    expect(html).toContain('<img src="data:image/png;base64,')
    expect(html).toContain('<p id="bk-end">')
  })
})

describe('searchBook', () => {
  it('finds every place in every chapter, whatever the case, with its number in the chapter', async () => {
    const book = await openEpub(epub3())
    const hits = await searchBook(book, 'rabbit')
    expect(hits.map((h) => [h.chapter, h.nth])).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
    ])
    expect(hits[0].snippet).toContain('The Rabbit says hello')
    expect(hits[0].chapterTitle).toBe('Chapter One')
  })

  it('finds nothing for an empty or missing word, and stops at the limit', async () => {
    const book = await openEpub(epub3())
    expect(await searchBook(book, '  ')).toEqual([])
    expect(await searchBook(book, 'zebra')).toEqual([])
    expect(await searchBook(book, 'rabbit', 2)).toHaveLength(2)
  })
})
