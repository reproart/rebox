import { describe, expect, it } from 'vitest'
import { extractPage } from './extract'

const long = 'This is a paragraph of an article with enough words to be an article for the reader. '.repeat(8)
const page = (body: string) =>
  `<html><head><title>T</title></head><body><article><h1>Heading</h1><p>${long}</p>${body}<p>${long}</p></article></body></html>`

describe('pictures of a page', () => {
  const photo = '<img src="/img/cat.jpg" alt="A cat" width="800" height="600">'

  it('stay as [image: caption] when pictures are not asked for', () => {
    expect(extractPage(page(photo), 'https://example.com/a').markdown).toContain('[image: A cat]')
    expect(extractPage(page(photo), 'https://example.com/a').markdown).not.toContain('![')
  })

  it('become Markdown pictures with absolute addresses when asked for', () => {
    const { markdown } = extractPage(page(photo), 'https://example.com/a', { images: true })
    expect(markdown).toContain('![A cat](https://example.com/img/cat.jpg)')
  })

  it('take the widest candidate of srcset and the lazy-loading attributes', () => {
    const { markdown } = extractPage(
      page(
        '<img srcset="/s.jpg 320w, /l.jpg 1200w" alt="Wide"><img data-src="/lazy.png" alt="Lazy" src="data:image/gif;base64,R0lG">'
      ),
      'https://example.com/a',
      { images: true }
    )
    expect(markdown).toContain('![Wide](https://example.com/l.jpg)')
    expect(markdown).toContain('![Lazy](https://example.com/lazy.png)')
  })

  it('leave out small pictures, icons, logos, trackers, SVG and data addresses', () => {
    const { markdown } = extractPage(
      page(
        [
          '<img src="/a.png" alt="small" width="32" height="32">',
          '<img src="/static/logo.png" alt="logo">',
          '<img src="/icons/share.png" alt="share">',
          '<img src="/pixel.gif" alt="">',
          '<img src="/diagram.svg" alt="svg">',
          '<img src="data:image/png;base64,AAAA" alt="inline">',
          '<img src="/real.jpg" alt="Real">',
        ].join('')
      ),
      'https://example.com/a',
      { images: true }
    )
    const pictures = markdown.match(/!\[[^\]]*\]\([^)]*\)/g) ?? []
    expect(pictures).toEqual(['![Real](https://example.com/real.jpg)'])
  })

  it('keep at most a dozen pictures per page', () => {
    const many = Array.from({ length: 30 }, (_, i) => `<img src="/p${i}.jpg" alt="p${i}">`).join('')
    const { markdown } = extractPage(page(many), 'https://example.com/a', { images: true })
    expect((markdown.match(/!\[/g) ?? []).length).toBe(12)
  })
})
