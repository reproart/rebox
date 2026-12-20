import { describe, expect, it } from 'vitest'
import {
  browserSearchUrl,
  cleanSearchQuery,
  domainOf,
  isOnlyMenus,
  linkMarkdown,
  realLink,
  sourceExcerpt,
  withoutMenus,
} from './selection-search'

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

const MENUS = `Company Information

- [About Us](https://x.y/about)
- [Investors](https://x.y/inv)
- [Careers](https://x.y/jobs)

News and Events

- [Newsroom](https://x.y/news)
- [Blog](https://x.y/blog)
- [Events](https://x.y/events)

Follow X`

describe('withoutMenus / isOnlyMenus', () => {
  it('takes the menus and their names out of a page that has text', () => {
    const text = `${'A real sentence of the page about the subject. '.repeat(3)}\n\n${MENUS}`
    expect(withoutMenus(text)).toBe('A real sentence of the page about the subject. '.repeat(3).trim())
    expect(isOnlyMenus(text)).toBe(false)
  })

  it('leaves a text alone when nothing but menus is on the page, and says so', () => {
    expect(withoutMenus(MENUS)).toBe(MENUS)
    expect(isOnlyMenus(MENUS)).toBe(true)
  })

  it('does not take a listing of headlines for menus', () => {
    const listing = [1, 2, 3, 4, 5]
      .map((n) => `- [A long headline of the news item number ${n} on the front page](https://n.y/${n})`)
      .join('\n')
    expect(isOnlyMenus(listing)).toBe(false)
  })

  it('a short page with no menu is a short page, and only an empty one has no text', () => {
    expect(isOnlyMenus('A paragraph with enough words in it to be called a text of a page, for sure, and more.')).toBe(
      false
    )
    expect(isOnlyMenus('')).toBe(true)
  })
})
