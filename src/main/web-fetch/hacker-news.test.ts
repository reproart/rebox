// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { extractPage } from './extract'

const row = (indent: number, user: string, text: string) =>
  `<tr class="athing comtr"><td><table><tr><td class="ind" indent="${indent}"><img src="s.gif"></td><td class="default">` +
  `<div><span class="comhead"><a href="user?id=${user}">${user}</a> <span class="age"><a href="item?id=1">2 hours ago</a></span>` +
  `<span class="navs"> | <a href="#2">next</a></span></span></div><br><div class="comment">${text}</div></td></tr></table></td></tr>`
const page = (rows: string, more = '') =>
  `<html><head><title>Ask HN: Which? | Hacker News</title></head><body><table><tr><td><table class="fatitem">
  <tr><td><span class="titleline"><a href="https://example.com/a">Which one?</a></span></td></tr>
  <tr><td><span class="score">475 points</span> by <a href="user?id=asker">asker</a> <span class="age">9 hours ago</span></td></tr>
  <tr><td><div class="toptext">The question.<p>Its second part.</div></td></tr></table>
  <table class="comment-tree">${rows}</table>${more}</td></tr></table></body></html>`
const text = (t: string) => `<div class="commtext c00">${t}</div>`
const URL_ = 'https://news.ycombinator.com/item?id=1'

describe('a discussion of Hacker News', () => {
  it('keeps the question, the points, the authors and what answers what', () => {
    const { title, markdown } = extractPage(
      page(row(0, 'ann', text('First.<p>More of it.')) + row(1, 'bob', text('Answer.')) + row(0, 'cat', '[flagged]')),
      URL_
    )
    expect(title).toBe('Which one?')
    expect(markdown).toBe(
      [
        '# Which one?',
        '475 points · asker · 9 hours ago',
        'https://example.com/a',
        'The question.\n\nIts second part.',
        '## Comments: 3 on this page, which is all of them',
        '- **ann** · 2 hours ago\n  First.\n\n  More of it.',
        '  - **bob** · 2 hours ago\n    Answer.',
        '- **cat** · 2 hours ago\n  [flagged]',
      ].join('\n\n')
    )
  })
  it('says where the other comments are', () => {
    const { markdown } = extractPage(
      page(row(0, 'ann', text('x')), '<a class="morelink" href="item?id=1&p=2">More</a>'),
      URL_
    )
    expect(markdown).toContain('1 on this page, more at https://news.ycombinator.com/item?id=1&p=2')
  })
  it('is told by the address: another site with such marks is read as any page', () => {
    expect(extractPage(page(row(0, 'ann', text('x'))), 'https://example.com/item?id=1').markdown).not.toContain(
      '## Comments'
    )
  })
})

describe('a table that only places the text', () => {
  it('becomes paragraphs, and posts are parted', () => {
    const html = (cells: string) => `<html><body><table>${cells}</table></body></html>`
    const base = 'https://example.com/'
    expect(extractPage(html('<tr><td></td><td>one</td></tr><tr><td>two</td></tr>'), base).markdown).toBe('one\n\ntwo')
    expect(extractPage(html('<tr><td><p>one</p><p>more</p></td></tr><tr><td>two</td></tr>'), base).markdown).toBe(
      'one\n\nmore\n\n---\n\ntwo'
    )
    expect(extractPage(html('<tr><td>a|b</td><td><p>1</p><p>2</p></td></tr>'), base).markdown).toContain(
      '| a\\|b | 1 2 |'
    )
  })
})
