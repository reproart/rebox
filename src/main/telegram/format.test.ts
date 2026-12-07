import { describe, expect, it } from 'vitest'
import { splitMarkdown, telegramChunks, toTelegramHtml } from './format'

describe('toTelegramHtml', () => {
  it('escapes HTML and keeps plain text', () => {
    expect(toTelegramHtml('a < b & c > d')).toBe('a &lt; b &amp; c &gt; d')
  })

  it('converts bold, italic, strike, headings, lists and links', () => {
    expect(toTelegramHtml('**bold** and *it* and ~~gone~~')).toBe('<b>bold</b> and <i>it</i> and <s>gone</s>')
    expect(toTelegramHtml('## Title\n- one\n- two')).toBe('<b>Title</b>\n• one\n• two')
    expect(toTelegramHtml('see [docs](https://example.com/a?x=1&y=2)')).toBe(
      'see <a href="https://example.com/a?x=1&amp;y=2">docs</a>'
    )
  })

  it('does not turn snake_case or arithmetic into italics', () => {
    expect(toTelegramHtml('use parse_link_tool and 2*3*4')).toBe('use parse_link_tool and 2*3*4')
  })

  it('leaves unsafe link schemes as text', () => {
    expect(toTelegramHtml('[x](javascript:alert(1))')).not.toContain('<a')
  })

  it('keeps code as code, escaped and untouched by the other rules', () => {
    expect(toTelegramHtml('run `a_b *c* <d>` now')).toBe('run <code>a_b *c* &lt;d&gt;</code> now')
    expect(toTelegramHtml('```js\nconst a = "<x>" && **y**\n```')).toBe(
      '<pre><code class="language-js">const a = "&lt;x&gt;" &amp;&amp; **y**</code></pre>'
    )
  })

  it('puts a table in a monospace block', () => {
    expect(toTelegramHtml('| a | b |\n|---|---|\n| 1 | 2 |')).toBe('<pre>| a | b |\n|---|---|\n| 1 | 2 |</pre>')
  })

  it('makes a quote', () => {
    expect(toTelegramHtml('> quoted\n> more\n\nafter')).toBe('<blockquote>quoted\nmore</blockquote>\n\nafter')
  })

  it('closes an unfinished code fence (a streamed or cut answer)', () => {
    expect(toTelegramHtml('```py\nprint(1)')).toBe('<pre><code class="language-py">print(1)</code></pre>')
  })
})

describe('splitMarkdown', () => {
  it('returns short text whole and nothing for empty text', () => {
    expect(splitMarkdown('hello', 100)).toEqual(['hello'])
    expect(splitMarkdown('   ', 100)).toEqual([])
  })

  it('cuts at paragraph ends', () => {
    const para = 'word '.repeat(30).trim()
    const pieces = splitMarkdown(`${para}\n\n${para}\n\n${para}`, 400)
    expect(pieces.length).toBeGreaterThan(1)
    expect(pieces.every((p) => p.length <= 400)).toBe(true)
    expect(pieces.join('\n\n')).toBe(`${para}\n\n${para}\n\n${para}`)
  })

  it('keeps a short code block whole and splits a long one with its fence on every piece', () => {
    const lines = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n')
    const pieces = splitMarkdown(`intro\n\n\`\`\`py\n${lines}\n\`\`\`\n\noutro`, 500)
    expect(pieces.every((p) => p.length <= 520)).toBe(true)
    expect(pieces.length).toBeGreaterThan(2)
    // every piece has balanced fences, so none is left with an open code block
    expect(pieces.every((p) => (p.match(/```/g) ?? []).length % 2 === 0)).toBe(true)
    expect(pieces.slice(1, -1).every((p) => p.startsWith('```py') && p.endsWith('```'))).toBe(true)
    expect(pieces.join('\n')).toContain('line 199')
  })

  it('cuts one endless line', () => {
    const pieces = splitMarkdown('x'.repeat(1000), 300)
    expect(pieces.every((p) => p.length <= 300)).toBe(true)
    expect(pieces.join('').length).toBe(1000)
  })
})

describe('telegramChunks', () => {
  it('stays under the 4096 limit even when escaping makes the text longer', () => {
    const chunks = telegramChunks('<>&'.repeat(3000))
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((c) => c.html.length <= 4096 && c.plain.length <= 4096)).toBe(true)
  })

  it('gives a plain text fallback without markup', () => {
    const [chunk] = telegramChunks('**bold** `code`')
    expect(chunk.html).toBe('<b>bold</b> <code>code</code>')
    expect(chunk.plain).toBe('bold code')
  })
})
