import { parseHTML } from 'linkedom'
import { zimImageUrl } from '../../shared/answer-images'

/**
 * Reading ZIM content served by kiwix-serve: search results and articles, split into sections.
 * After go_proxy_min's internal/services/wiki.go (ask@wiki), where one long article (a whole
 * reference manual) made "the first N characters" useless: the article is cut at h1–h4 and the
 * sections that match the query are returned.
 */

export interface ZimHit {
  book: string
  title: string
  /** article path inside the book, as used in /content/<book>/<path> */
  path: string
  snippet: string
  words?: number
}

export interface ZimSection {
  heading: string
  text: string
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(Number.parseInt(n, 16)))
    .replace(/&amp;/g, '&')
}

function tag(item: string, name: string): string {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(item)
  return m ? decodeEntities(m[1]).trim() : ''
}

/** kiwix-serve /search?...&format=xml (OpenSearch RSS) → hits */
export function parseSearchXml(xml: string): { total: number; hits: ZimHit[] } {
  const total = Number(/<opensearch:totalResults>(\d+)</.exec(xml)?.[1] ?? 0)
  const hits: ZimHit[] = []
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const link = tag(m[1], 'link')
    const parsed = /^\/content\/([^/]+)\/(.+)$/.exec(link)
    if (!parsed) continue
    hits.push({
      book: parsed[1],
      path: decodeURIComponent(parsed[2]),
      title: tag(m[1], 'title'),
      snippet: tag(m[1], 'description')
        .replace(/<\/?b>/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
      words: Number(tag(m[1], 'wordCount')) || undefined,
    })
  }
  return { total, hits }
}

const SKIP = new Set(['script', 'style', 'nav', 'header', 'footer', 'noscript', 'template', 'svg'])
const HEADING = /^h[1-4]$/
const BLOCK =
  /^(p|div|li|ul|ol|dl|dt|dd|tr|table|thead|tbody|section|article|details|summary|blockquote|pre|figure|figcaption|br|hr|h[5-6])$/

/** Where an article is, to find the pictures in it: they are listed with addresses the model can show */
export interface ZimImageContext {
  book: string
  /** the article's path in the book */
  path: string
}

const MIN_IMAGE_SIDE = 100
const IMAGES_PER_SECTION = 4
const IMAGES_PER_ARTICLE = 30
/** Pictures that are part of the page's furniture or of its formulas, not of what it explains */
const FURNITURE =
  /(^|[/_.-])(icon|logo|sprite|ambox|flag|symbol|edit|commons-logo|wikidata|padlock|pencil)([/_.\d-]|$)/i

/** `[picture: caption | rebox-zim://…]`: a picture of the article the model can show in its answer */
function zimPicture(node: Element, context: ZimImageContext): string {
  const src = node.getAttribute('src')?.trim()
  if (!src || /^data:/i.test(src)) return ''
  if (/math/i.test(node.getAttribute('class') ?? '')) return ''
  const side = (name: string) => Number.parseInt(node.getAttribute(name) ?? '', 10)
  const w = side('width')
  const h = side('height')
  if ((w > 0 && w < MIN_IMAGE_SIDE) || (h > 0 && h < MIN_IMAGE_SIDE)) return ''
  let target: URL
  try {
    // the article is /content/<book>/<path>; a picture is addressed relative to it
    const articleAt = `http://zim.invalid/content/${encodeURIComponent(context.book)}/${context.path
      .replace(/^\/+/, '')
      .split('/')
      .map(encodeURIComponent)
      .join('/')}`
    target = new URL(src, articleAt)
  } catch {
    return ''
  }
  const prefix = `/content/${encodeURIComponent(context.book)}/`
  if (target.hostname !== 'zim.invalid' || !target.pathname.startsWith(prefix)) return ''
  const path = decodeURIComponent(target.pathname.slice(prefix.length))
  if (FURNITURE.test(path.split('/').pop() ?? '')) return ''
  const alt = (node.getAttribute('alt') ?? '').replace(/[\[\]|\n]+/g, ' ').trim()
  return `[picture: ${alt || 'no caption'} | ${zimImageUrl(context.book, path)}]`
}

/**
 * Article HTML → its title and h1–h4 sections, in document order (text before the first heading as an
 * untitled one). With `images`, the article's pictures stand in the text where they are.
 */
export function htmlToSections(html: string, images?: ZimImageContext): { title: string; sections: ZimSection[] } {
  const { document } = parseHTML(html)
  const title = document.querySelector('title')?.textContent?.trim() ?? ''
  const sections: ZimSection[] = []
  let heading = ''
  let buf = ''
  const flush = () => {
    const text = buf
      .split('\n')
      .map((l) => l.replace(/[ \t ]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
    if (heading || text) sections.push({ heading, text })
    buf = ''
  }
  let inSection = 0
  let inArticle = 0
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      buf += node.textContent ?? ''
      return
    }
    if (node.nodeType !== 1) return
    const name = (node as Element).tagName.toLowerCase()
    if (SKIP.has(name)) return
    if (name === 'img' && images && inSection < IMAGES_PER_SECTION && inArticle < IMAGES_PER_ARTICLE) {
      const picture = zimPicture(node as Element, images)
      if (picture) {
        inSection++
        inArticle++
        buf += `\n${picture}\n`
      }
      return
    }
    if (HEADING.test(name)) {
      flush()
      inSection = 0
      heading = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
      return
    }
    const block = BLOCK.test(name)
    if (block) buf += '\n'
    if (name === 'td' || name === 'th') buf += ' | '
    for (const child of Array.from(node.childNodes)) walk(child)
    if (block) buf += '\n'
  }
  walk(document.body ?? document.documentElement)
  flush()
  return { title, sections }
}

/** Content words (3+ letters or digits), lowercased */
export function queryTokens(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => [...w].length >= 3)
}

/**
 * The sections that answer the query, best first, within maxChars. Word matches count with a
 * prefix allowance ("metatable" matches "metatables", but "table" does not match inside
 * "metatable"), at most 3 per word so a long section can't win by length, and a heading match
 * weighs 3. Sections below half the best score are incidental and left out.
 */
export function pickSections(sections: ZimSection[], query: string, maxChars: number): ZimSection[] {
  const toks = queryTokens(query)
  if (toks.length === 0) return []
  const ranked: { i: number; score: number }[] = []
  sections.forEach((s, i) => {
    const head = queryTokens(s.heading)
    const body = queryTokens(s.text)
    let score = 0
    for (const q of toks) {
      let hits = 0
      for (const w of body) {
        if (w.startsWith(q) && ++hits >= 3) break
      }
      score += hits
      if (head.some((w) => w.startsWith(q))) score += 3
    }
    if (score > 0) ranked.push({ i, score })
  })
  if (ranked.length === 0) return []
  ranked.sort((a, b) => b.score - a.score)
  const floor = Math.max(1, Math.floor(ranked[0].score / 2))
  const out: ZimSection[] = []
  let used = 0
  for (const r of ranked) {
    if (out.length > 0 && r.score < floor) break
    const s = sections[r.i]
    const size = s.heading.length + s.text.length
    if (out.length > 0 && used + size > maxChars) break
    out.push(used + size > maxChars ? { ...s, text: `${s.text.slice(0, Math.max(0, maxChars - used))}…` } : s)
    used += size
    if (used >= maxChars) break
  }
  return out
}

export function formatSections(sections: ZimSection[]): string {
  return sections
    .map((s) => (s.heading ? `## ${s.heading}\n${s.text}` : s.text))
    .join('\n\n')
    .trim()
}
