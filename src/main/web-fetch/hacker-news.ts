/**
 * A discussion of Hacker News. The page is a table in a table, and the search for its "article" left out the question,
 * the points, who wrote what and what answers what, and about a quarter of the comments. Everything is in the page, so
 * it is read by its own marks: each comment with its author, set in under the one it answers.
 */

interface Element_ {
  textContent: string | null
  innerHTML: string
  getAttribute(name: string): string | null
  querySelector(selector: string): Element_ | null
  querySelectorAll(selector: string): ArrayLike<Element_>
}

const words = (e: Element_ | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim()

const USER = 'a[href^="user?id="]'

/** The discussion as Markdown; null when the page is not one, or is not built as it used to be */
export function readDiscussion(
  document: Pick<Element_, 'querySelector' | 'querySelectorAll'>,
  url: string,
  toMarkdown: (html: string, base: string) => string
): { title: string; markdown: string } | null {
  const { hostname, pathname } = new URL(url)
  if (hostname !== 'news.ycombinator.com' || pathname !== '/item') return null
  const top = document.querySelector('.fatitem')
  if (!top) return null

  const text = (e: Element_ | null) => (e ? toMarkdown(e.innerHTML, url) : '')
  const link = top.querySelector('.titleline a')
  // the page of one comment has no title of its own
  const title = words(link) || words(top.querySelector('.onstory')) || 'Hacker News'
  const href = link?.getAttribute('href') ?? ''
  const about = [
    [words(top.querySelector('.score')), words(top.querySelector(USER)), words(top.querySelector('.age'))]
      .filter(Boolean)
      .join(' · '),
    /^https?:/.test(href) ? href : '',
    text(top.querySelector('.toptext') ?? top.querySelector('.commtext')),
  ]

  const rows = Array.from(document.querySelectorAll('tr.comtr'))
  const comments = rows.map((row) => {
    const depth = Number(row.querySelector('.ind')?.getAttribute('indent')) || 0
    const who = words(row.querySelector(USER)) || 'unknown'
    const body = text(row.querySelector('.commtext')) || words(row.querySelector('.comment')) || '(no text)'
    const pad = '  '.repeat(depth)
    return [`- **${who}** · ${words(row.querySelector('.age'))}`, ...body.split('\n').map((l) => (l ? `  ${l}` : l))]
      .map((l) => (l ? pad + l : l))
      .join('\n')
  })
  const more = document.querySelector('a.morelink')?.getAttribute('href')
  const count = `## Comments: ${comments.length} on this page${more ? `, more at ${new URL(more, url)}` : ', which is all of them'}`
  return {
    title,
    markdown: [`# ${title}`, ...about, count, ...comments].filter(Boolean).join('\n\n'),
  }
}
