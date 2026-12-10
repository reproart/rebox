import { describe, expect, it } from 'vitest'
import { snapshotDate } from './kiwix'
import { formatSections, htmlToSections, parseSearchXml, pickSections, queryTokens } from './reader'

// trimmed from kiwix-serve 3.8.2: /search?content=…&pattern=heroin%20arrest&format=xml
const SEARCH_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">
  <channel>
    <opensearch:totalResults>2</opensearch:totalResults>
    <item>
      <title>Ray (film)</title>
      <link>/content/wikipedia_en_ray-charles_nopic_2026-10/Ray_(film)</link>
        <description>...<b>arrest</b> for <b>heroin</b> possession is made public, to Della&apos;s dismay...</description>
        <book><title>Ray Charles</title></book>
        <wordCount>2047</wordCount>
    </item>
    <item>
      <title>It Should&apos;ve Been Me</title>
      <link>/content/wikipedia_en_ray-charles_nopic_2026-10/It_Should%27ve_Been_Me</link>
        <description>...song...</description>
    </item>
  </channel>
</rss>`

const ARTICLE = `<html><head><title>Lua 5.4 Reference Manual</title><style>.x{}</style></head><body>
<nav>Skip me</nav>
<p>Lua is a powerful, efficient scripting language.</p>
<h2>Metatables and Metamethods</h2>
<p>Every value in Lua can have a metatable.</p><p>A metatable controls behaviour.</p>
<h2>table.sort</h2>
<p>Sorts the list elements in a given order, in-place.</p>
<table><tr><th>arg</th><th>meaning</th></tr><tr><td>list</td><td>the table to sort</td></tr></table>
<h3>Notes</h3>
<p>The sort algorithm is not stable.</p>
<script>alert(1)</script>
</body></html>`

describe('parseSearchXml', () => {
  it('reads hits with book, decoded path, clean snippet and word count', () => {
    const { total, hits } = parseSearchXml(SEARCH_XML)
    expect(total).toBe(2)
    expect(hits[0]).toEqual({
      book: 'wikipedia_en_ray-charles_nopic_2026-10',
      path: 'Ray_(film)',
      title: 'Ray (film)',
      snippet: "...arrest for heroin possession is made public, to Della's dismay...",
      words: 2047,
    })
    expect(hits[1]).toMatchObject({ path: "It_Should've_Been_Me", title: "It Should've Been Me" })
  })
})

describe('htmlToSections', () => {
  it('splits at h1–h4, keeps paragraphs, skips chrome and scripts', () => {
    const { title, sections } = htmlToSections(ARTICLE)
    expect(title).toBe('Lua 5.4 Reference Manual')
    expect(sections.map((s) => s.heading)).toEqual(['', 'Metatables and Metamethods', 'table.sort', 'Notes'])
    expect(sections[0].text).toBe('Lua is a powerful, efficient scripting language.')
    expect(sections[1].text).toBe('Every value in Lua can have a metatable.\nA metatable controls behaviour.')
    expect(sections[2].text).toContain('| arg | meaning')
    expect(sections.map((s) => s.text).join(' ')).not.toMatch(/Skip me|alert/)
  })
})

describe('pickSections', () => {
  const { sections } = htmlToSections(ARTICLE)

  it('prefers the section titled with the term, and "table" does not match inside "metatable"', () => {
    expect(pickSections(sections, 'table sort', 5000).map((s) => s.heading)).toEqual(['table.sort'])
    expect(pickSections(sections, 'metatable', 5000)[0].heading).toBe('Metatables and Metamethods')
  })

  it('returns nothing for a query without content words, and respects the size limit', () => {
    expect(pickSections(sections, 'a an', 5000)).toEqual([])
    const [one] = pickSections(sections, 'metatable', 20)
    expect(one.text.endsWith('…')).toBe(true)
  })

  it('formats sections as markdown', () => {
    expect(
      formatSections([
        { heading: 'Notes', text: 'Not stable.' },
        { heading: '', text: 'Intro' },
      ])
    ).toBe('## Notes\nNot stable.\n\nIntro')
    expect(queryTokens('Как работает table.sort?')).toEqual(['как', 'работает', 'table', 'sort'])
  })
})

describe('snapshotDate', () => {
  it('takes the date from the file name, month or day precision', () => {
    expect(snapshotDate('', 'wikipedia_en_ray-charles_nopic_2026-10')).toBe('2026-10')
    expect(snapshotDate('', 'devdocs_en_python_2024-03-15')).toBe('2024-03-15')
  })
  it('falls back to the catalog date, else nothing', () => {
    expect(snapshotDate('2025-02-07T00:00:00Z', 'medlineplus')).toBe('2025-02-07')
    expect(snapshotDate('', 'medlineplus')).toBe('')
  })
})

describe('pictures of an article', () => {
  const html = `<html><head><title>Heart</title></head><body>
    <p>The heart pumps blood.</p>
    <figure><img src="../I/heart diagram.png" alt="Heart: [chambers] | diagram" width="300" height="320"><figcaption>Chambers</figcaption></figure>
    <img src="../I/Icon_edit.png" alt="edit" width="16" height="16">
    <img src="../I/Padlock.svg" alt="lock">
    <img class="mwe-math-fallback-image-inline" src="../I/math1.svg" alt="x">
    <img src="http://elsewhere.example/x.png" alt="outside">
    <img src="data:image/png;base64,AAAA" alt="inline">
    <h2>Valves</h2>
    <img src="../I/valves.jpg" alt="Valves" width="640">
  </body></html>`

  it('are not listed unless asked for', () => {
    const { sections } = htmlToSections(html)
    expect(formatSections(sections)).not.toContain('rebox-zim')
  })

  it('are listed where they stand, with an address the model can show', () => {
    const { sections } = htmlToSections(html, { book: 'wikipedia_en', path: 'A/Heart' })
    const text = formatSections(sections)
    expect(text).toContain('[picture: Heart: chambers diagram | rebox-zim://wikipedia_en/I/heart%20diagram.png]')
    // under its heading
    expect(sections.find((s) => s.heading === 'Valves')?.text).toContain('rebox-zim://wikipedia_en/I/valves.jpg')
  })

  it('leave out icons, formulas, small ones, other sites and data addresses', () => {
    const { sections } = htmlToSections(html, { book: 'wikipedia_en', path: 'A/Heart' })
    const text = formatSections(sections)
    expect(text).not.toMatch(/Icon_edit|Padlock|math1|elsewhere|data:/)
  })

  it('are at most four to a section', () => {
    const many = `<html><body><p>x</p>${Array.from({ length: 9 }, (_, i) => `<img src="../I/p${i}.png" alt="p${i}" width="300">`).join('')}</body></html>`
    const text = formatSections(htmlToSections(many, { book: 'b', path: 'A/X' }).sections)
    expect((text.match(/\[picture:/g) ?? []).length).toBe(4)
  })
})
