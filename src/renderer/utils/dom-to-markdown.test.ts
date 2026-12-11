// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { domToMarkdown } from './dom-to-markdown'

const md = (html: string) => {
  const box = document.createElement('div')
  box.innerHTML = html
  const range = document.createRange()
  range.selectNodeContents(box)
  return domToMarkdown(range.cloneContents())
}

describe('a selection back to Markdown', () => {
  it('keeps links, as in the case that lost them', () => {
    expect(
      md(
        '<ol><li><p><strong>Anthropic Explore — «магазин»</strong><br>Официальное название</p></li></ol><p>Ссылки: <a href="https://anthropic.com/news/x">статья Anthropic</a> • <a href="https://news.ycombinator.com/item?id=1">обсуждение на HN</a></p>'
      )
    ).toBe(
      '1. **Anthropic Explore — «магазин»**\n   Официальное название\n\nСсылки: [статья Anthropic](https://anthropic.com/news/x) • [обсуждение на HN](https://news.ycombinator.com/item?id=1)'
    )
  })

  it('keeps emphasis, inline code, strikethrough and headings', () => {
    expect(
      md(
        '<h2>Plan</h2><p>Use <em>fast</em> and <strong>safe</strong> ways, run <code>npm test</code>, drop <del>old</del>.</p>'
      )
    ).toBe('## Plan\n\nUse *fast* and **safe** ways, run `npm test`, drop ~~old~~.')
    expect(md('<p>a <code>`tick`</code> b</p>')).toBe('a `` `tick` `` b')
  })

  it('keeps lists, ordered and nested, and the start number', () => {
    expect(md('<ul><li>one</li><li>two<ul><li>two a</li><li>two b</li></ul></li></ul>')).toBe(
      '- one\n- two\n  - two a\n  - two b'
    )
    expect(md('<ol start="3"><li>third</li><li>fourth</li></ol>')).toBe('3. third\n4. fourth')
    // a loose list (paragraphs inside items) stays a list
    expect(md('<ul><li><p>first</p></li><li><p>second</p></li></ul>')).toBe('- first\n- second')
  })

  it("keeps a code block with its language, without the app's own header and buttons", () => {
    const html = `<div data-code-language="python"><div data-note-skip><span>Python</span><button>copy</button></div><pre class="shiki"><code><span>print(</span><span>"hi"</span><span>)</span>\n</code></pre></div>`
    expect(md(html)).toBe('```python\nprint("hi")\n```')
    // react-markdown wraps the block in a <pre> of its own
    expect(md(`<pre>${html}</pre>`)).toBe('```python\nprint("hi")\n```')
    // a plain <pre> takes its language from the class of its code
    expect(md('<pre><code class="language-js">let a = 1</code></pre>')).toBe('```js\nlet a = 1\n```')
    expect(md('<pre><code>let a = 1</code></pre>')).toBe('```\nlet a = 1\n```')
    // a block that holds backticks gets a longer fence
    expect(md('<pre>use ``` here</pre>')).toBe('````\nuse ``` here\n````')
  })

  it('keeps a table', () => {
    expect(
      md(
        '<table><thead><tr><th>Name</th><th>Size</th></tr></thead><tbody><tr><td>a|b</td><td>1</td></tr></tbody></table>'
      )
    ).toBe('| Name | Size |\n| --- | --- |\n| a\\|b | 1 |')
  })

  it('keeps a quote and a rule', () => {
    expect(md('<blockquote><p>wise words</p><p>more</p></blockquote><hr><p>after</p>')).toBe(
      '> wise words\n>\n> more\n\n---\n\nafter'
    )
  })

  it('brings formulas back as TeX, not as the drawn glyphs', () => {
    const katex = (t: string) =>
      `<span class="katex"><span class="katex-mathml"><math><semantics><mrow></mrow><annotation encoding="application/x-tex">${t}</annotation></semantics></math></span><span class="katex-html" aria-hidden="true"><span>x</span><span>2</span></span></span>`
    expect(md(`<p>Area is ${katex('\\pi r^2')} here</p>`)).toBe('Area is $\\pi r^2$ here')
    expect(md(`<span class="katex-display">${katex('E=mc^2')}</span>`)).toBe('$$\nE=mc^2\n$$')
  })

  it('takes a picture by its original address, not the one the app loads it from, and drops a blob', () => {
    expect(md('<img alt="Cat" src="rebox-image://web/abc" data-original-src="https://example.com/cat.jpg">')).toBe(
      '![Cat](https://example.com/cat.jpg)'
    )
    expect(md('<img alt="Heart" src="rebox-image://zim/b/I/h.png" data-original-src="rebox-zim://b/I/h.png">')).toBe(
      '![Heart](rebox-zim://b/I/h.png)'
    )
    expect(md('<img alt="Local" src="blob:xyz">')).toBe('Local')
  })

  it('leaves out controls and hidden things, and is plain for plain text', () => {
    expect(md('Just <button>Copy</button>text<script>x</script><span aria-hidden="true">hidden</span>')).toBe(
      'Just text'
    )
    expect(md('plain   text\nwith   spaces')).toBe('plain text with spaces')
    expect(md('')).toBe('')
  })

  it('turns a link without an address into its text, and does not take javascript links', () => {
    expect(md('<a>no address</a> and <a href="javascript:alert(1)">trap</a>')).toBe('no address and trap')
  })
})
