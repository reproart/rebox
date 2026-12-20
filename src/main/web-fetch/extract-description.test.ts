import { describe, expect, it } from 'vitest'
import { extractPage, proseLength } from './extract'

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
