/** Helpers of "Search" next to a selection in a message (see components/session/SelectionSearchPanel.tsx) */

const MAX_QUERY = 128

/** A selected passage as a search query: one line, single spaces, not longer than a search will take (cut at a word) */
export function cleanSearchQuery(selected: string): string {
  const one = selected.replace(/\s+/g, ' ').trim()
  if (one.length <= MAX_QUERY) return one
  const cut = one.slice(0, MAX_QUERY)
  const space = cut.lastIndexOf(' ')
  return (space > MAX_QUERY * 0.6 ? cut.slice(0, space) : cut).trim()
}

/**
 * Bing gives its results as its own redirects (`bing.com/ck/a?…&u=a1aHR0…`), which hide the site and the real address.
 * The address is in `u`: "a1" and then the link in base64. Any other link is returned as it is.
 */
export function realLink(link: string): string {
  try {
    const url = new URL(link)
    if (/(^|\.)bing\.com$/.test(url.hostname) && url.pathname.startsWith('/ck/')) {
      const u = url.searchParams.get('u')
      if (u?.startsWith('a1')) {
        const b64 = u.slice(2).replace(/-/g, '+').replace(/_/g, '/')
        const decoded = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
        if (/^https?:\/\//.test(decoded)) return decoded
      }
    }
  } catch {
    // not a link, or not one that can be read: as it is
  }
  return link
}

/** The same search in the browser's own search page */
export function browserSearchUrl(query: string): string {
  return `https://duckduckgo.com/?q=${encodeURIComponent(query)}`
}

/** "docs.example.com" of a link; the link itself when it is not one */
export function domainOf(link: string): string {
  try {
    return new URL(link).hostname.replace(/^www\./, '')
  } catch {
    return link
  }
}

/** A link for the input box, as Markdown. The name goes between brackets, so brackets in it are taken out */
export function linkMarkdown(title: string, url: string): string {
  const name = title.replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim() || domainOf(url)
  return `[${name}](${url})\n\n`
}

/**
 * A page's text for the input box: the source on the first line, then the excerpt as a quote (every line behind "> "),
 * and "…" when the page goes on. An empty line after it, for the question under it.
 */
export function sourceExcerpt(source: { title: string; url: string; content: string; truncated: boolean }): string {
  const lines = source.content
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
  if (source.truncated) lines.push('> …')
  return `${linkMarkdown(source.title, source.url).trimEnd()}\n\n${lines.join('\n')}\n\n`
}

const LINK_ITEM = /^\s*[-*]\s*\[[^\]]*\]\([^)]*\)\s*$/
/** The characters of a text outside its links, images and the marks of Markdown */
function proseChars(markdown: string): number {
  return markdown.replace(/!?\[[^\]]*\]\([^)]*\)/g, '').replace(/[-*#>|\s]/g, '').length
}

/** A block of three lines or more that are all links: a menu */
function isMenuBlock(block: string): boolean {
  const lines = block.split('\n').filter((l) => l.trim())
  return lines.length >= 3 && lines.every((l) => LINK_ITEM.test(l))
}

/** A short line with no end to it, such as "Company Information": the name of a menu */
function isMenuLabel(block: string): boolean {
  const line = block.trim()
  return !line.includes('\n') && line.split(/\s+/).length <= 5 && !/[.!?:;,]$/.test(line) && !/^#{1,6}\s/.test(line)
}

/**
 * The text of a page for the input box without the menus of the site (lists of links, with their names), which a
 * reader of the page does not see as its text. When nothing but menus is on the page the text is returned as it is:
 * see `isOnlyMenus`.
 */
export function withoutMenus(markdown: string): string {
  const blocks = markdown.replace(/\r\n?/g, '\n').split(/\n{2,}/)
  const drop = new Set<number>()
  blocks.forEach((block, i) => {
    if (!isMenuBlock(block)) return
    drop.add(i)
    if (i > 0 && isMenuLabel(blocks[i - 1])) drop.add(i - 1)
    // the last short line of a page after its menus ("Follow NVIDIA"), the name of a menu that was cut off
    if (i + 1 === blocks.length - 1 && isMenuLabel(blocks[i + 1])) drop.add(i + 1)
  })
  const kept = blocks.filter((_, i) => !drop.has(i)).join('\n\n')
  return proseChars(kept) >= MIN_PROSE ? kept.trim() : markdown
}

const MIN_PROSE = 80
/** The page has no text of its own: after its menus are taken away nothing readable is left, and what it holds is short names */
export function isOnlyMenus(markdown: string): boolean {
  if (proseChars(withoutMenus(markdown)) >= MIN_PROSE) return false
  const items = markdown.split('\n').filter((l) => LINK_ITEM.test(l))
  // a short page with no menu is a short page, not a page without text
  if (items.length < 3) return proseChars(markdown) === 0
  // headlines of a listing are long, the names of a menu are short
  const average = items.reduce((n, l) => n + (l.match(/\[([^\]]*)\]/)?.[1].length ?? 0), 0) / items.length
  return average < 28
}
