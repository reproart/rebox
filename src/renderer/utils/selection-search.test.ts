import { describe, expect, it } from 'vitest'
import { browserSearchUrl, cleanSearchQuery, domainOf, linkMarkdown, realLink, sourceExcerpt } from './selection-search'

describe('cleanSearchQuery', () => {
  it('makes one line of single spaces', () => {
    expect(cleanSearchQuery('  Modbus\n\n RTU   frame \t format ')).toBe('Modbus RTU frame format')
  })

  it('is cut at a word when it is too long', () => {
    const q = cleanSearchQuery(`${'слово '.repeat(40)}`)
    expect(q.length).toBeLessThanOrEqual(128)
    expect(q.endsWith('слово')).toBe(true)
  })
})

describe('links', () => {
  it('names the domain without www, and the address of a search in the browser', () => {
    expect(domainOf('https://www.example.com/a/b?x=1')).toBe('example.com')
    expect(domainOf('not a link')).toBe('not a link')
    expect(browserSearchUrl('a b&c')).toBe('https://duckduckgo.com/?q=a%20b%26c')
  })

  it('writes a Markdown link, without brackets in the name', () => {
    expect(linkMarkdown('Title [draft]', 'https://x.y/z')).toBe('[Title draft](https://x.y/z)\n\n')
    expect(linkMarkdown('', 'https://www.x.y/z')).toBe('[x.y](https://www.x.y/z)\n\n')
  })
})

describe('realLink', () => {
  it('takes the address out of a Bing redirect', () => {
    const wrapped =
      'https://www.bing.com/ck/a?!&&p=abc&ptn=3&u=a1aHR0cHM6Ly9lbi5tLndpa2lwZWRpYS5vcmcvd2lraS9IZWxsb18oQWRlbGVfc29uZyk&ntb=1'
    expect(realLink(wrapped)).toBe('https://en.m.wikipedia.org/wiki/Hello_(Adele_song)')
  })

  it('leaves any other link alone', () => {
    expect(realLink('https://example.com/a?u=a1aHR0cHM6Ly94Lnk')).toBe('https://example.com/a?u=a1aHR0cHM6Ly94Lnk')
    expect(realLink('https://www.bing.com/search?q=x')).toBe('https://www.bing.com/search?q=x')
    expect(realLink('https://www.bing.com/ck/a?u=a1!!!')).toBe('https://www.bing.com/ck/a?u=a1!!!')
    expect(realLink('not a link')).toBe('not a link')
  })
})

describe('sourceExcerpt', () => {
  it('puts the source, then the text as a quote, and marks a page that goes on', () => {
    const text = sourceExcerpt({
      title: 'Page',
      url: 'https://x.y/p',
      content: 'First line.\n\n\n\nSecond line.   ',
      truncated: true,
    })
    expect(text).toBe('[Page](https://x.y/p)\n\n> First line.\n>\n> Second line.\n> …\n\n')
  })

  it('has no "…" for a whole page', () => {
    expect(sourceExcerpt({ title: 'P', url: 'https://x.y', content: 'Text', truncated: false })).toBe(
      '[P](https://x.y)\n\n> Text\n\n'
    )
  })
})
