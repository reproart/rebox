import { describe, expect, it } from 'vitest'
import { extractPage, isShellLike, proseLength, tidyTranscript } from './extract'

const MENUS = `<div><h4>Company Information</h4><ul>${['About Us', 'Investors', 'Careers', 'Blog']
  .map((n) => `<li><a href="/${n}">${n}</a></li>`)
  .join('')}</ul></div>`

describe('a page whose text is not in its HTML', () => {
  it('begins with what the page says about itself in its head', () => {
    const html = `<html><head><title>Talk</title><meta name="description" content="How progress in biology will be powered by data."/></head><body>${MENUS}</body></html>`
    const { markdown } = extractPage(html, 'https://x.y/talk')
    expect(markdown.startsWith('How progress in biology will be powered by data.')).toBe(true)
    expect(markdown).toContain('About Us')
  })

  it('takes og:description when there is no description', () => {
    const html = `<html><head><meta property="og:description" content="From the social tags."/></head><body>${MENUS}</body></html>`
    expect(extractPage(html, 'https://x.y/').markdown.startsWith('From the social tags.')).toBe(true)
  })

  it('leaves a page with a text of its own as it is', () => {
    const text = 'A real paragraph of the article about the subject. '.repeat(20)
    const html = `<html><head><title>A</title><meta name="description" content="A summary of the article."/></head><body><article><h1>A</h1><p>${text}</p></article></body></html>`
    expect(extractPage(html, 'https://x.y/').markdown).not.toContain('A summary of the article.')
  })

  it('does not say it twice when the text begins with it', () => {
    const html = `<html><head><meta name="description" content="Short and sweet summary of this page"/></head><body><p>Short and sweet summary of this page, and nothing more.</p></body></html>`
    const { markdown } = extractPage(html, 'https://x.y/')
    expect(markdown.match(/Short and sweet summary/g)?.length).toBe(1)
  })
})

describe('proseLength', () => {
  it('does not count links, pictures and the marks of Markdown', () => {
    expect(proseLength('# Title\n\n- [A link](https://x.y)\n- ![pic](https://x.y/p.png)\n\n> word')).toBe(9)
  })
})

describe('tidyTranscript', () => {
  const lines = (n: number) =>
    Array.from({ length: n }, (_, i) => `00:${String(i * 3).padStart(2, '0')}\n\nWord number ${i} of the talk.`).join(
      '\n\n'
    )

  it('joins the speech under the stamps into paragraphs, each with the stamp it began at', () => {
    const out = tidyTranscript(lines(40))
    expect(out.startsWith('[00:00] Word number 0 of the talk. Word number 1 of the talk.')).toBe(true)
    expect(out).not.toMatch(/^00:\d\d$/m)
    expect(out.split('\n\n').length).toBeGreaterThan(1)
    expect(out.length).toBeLessThan(lines(40).length)
  })

  it('leaves alone a page with a few times in it, and the headings and lists of a page', () => {
    const page = '# Schedule\n\n09:00\n\nOpening\n\n10:30\n\nTalk'
    expect(tidyTranscript(page)).toBe(page)
    const withHeading = `# Talk\n\n${lines(20)}`
    expect(tidyTranscript(withHeading).startsWith('# Talk\n\n[00:00] Word number 0')).toBe(true)
  })
})

describe('isShellLike', () => {
  it('is true for menus around an empty place, and for an empty page', () => {
    expect(isShellLike('Summary.\n\n- [About](https://x.y/a)\n- [Jobs](https://x.y/b)\n- [Blog](https://x.y/c)')).toBe(
      true
    )
    expect(isShellLike('')).toBe(true)
  })

  it('is false for a text, and for a list of long headlines', () => {
    expect(isShellLike('A sentence of the page. '.repeat(30))).toBe(false)
    const headlines = [1, 2, 3, 4].map(
      (n) => `- [A long headline of the news item number ${n} on the front page](https://n.y/${n})`
    )
    expect(isShellLike(headlines.join('\n'))).toBe(false)
  })
})
