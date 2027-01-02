import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'
import { readDiscussion } from './hacker-news'

type Node_ = {
  nodeType: number
  nodeName: string
  textContent: string | null
  childNodes: ArrayLike<Node_>
  getAttribute?: (name: string) => string | null
  tagName?: string
}

const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'canvas', 'head', 'form', 'button'])
const BLOCK = new Set([
  'p',
  'div',
  'section',
  'article',
  'main',
  'header',
  'footer',
  'aside',
  'nav',
  'figure',
  'figcaption',
  'details',
  'summary',
  'address',
  'dl',
  'dt',
  'dd',
  'fieldset',
])

/** Collapse runs of blank lines and trailing spaces. */
function tidy(text: string): string {
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function inline(node: Node_, base: string): string {
  return tidy(children(node, base, { list: 0, pre: false })).replace(/\n+/g, ' ')
}

interface Ctx {
  list: number
  pre: boolean
}

/**
 * Pictures of the page that are kept in the text as `![caption](address)`, so that the model can show one in
 * its answer. Off unless asked (extractPage's `images`): other readers of a page want only its words.
 */
const IMAGES_PER_PAGE = 12
const MIN_IMAGE_SIDE = 150
/** What a page's furniture is called: logos, icons, trackers, avatars… */
const FURNITURE =
  /(^|[/_.-])(sprite|logo|icon|icons|avatar|favicon|pixel|tracker|tracking|badge|emoji|spacer|blank|loader|banner|ads?)([/_.-]|\d|$)/i
let imageState: { on: boolean; count: number } = { on: false, count: 0 }

function bestSource(node: Node_): string {
  const get = (name: string) => node.getAttribute?.(name)?.trim() || ''
  const srcset = get('srcset') || get('data-srcset')
  if (srcset) {
    // the widest candidate
    let best = ''
    let width = -1
    for (const item of srcset.split(',')) {
      const [url, size] = item.trim().split(/\s+/)
      const w = Number.parseInt(size ?? '', 10) || 0
      if (url && w > width) {
        best = url
        width = w
      }
    }
    if (best) return best
  }
  return get('src') || get('data-src') || get('data-original') || get('data-lazy-src')
}

function pageImage(node: Node_, base: string): string {
  if (!imageState.on || imageState.count >= IMAGES_PER_PAGE) return ''
  const raw = bestSource(node)
  if (!raw || /^data:/i.test(raw)) return ''
  const side = (name: string) => Number.parseInt(node.getAttribute?.(name) ?? '', 10)
  const w = side('width')
  const h = side('height')
  if ((w > 0 && w < MIN_IMAGE_SIDE) || (h > 0 && h < MIN_IMAGE_SIDE)) return ''
  const url = absolute(raw, base)
  if (!/^https?:/i.test(url)) return ''
  const pathname = new URL(url).pathname
  if (/\.(svg|ico)$/i.test(pathname) || FURNITURE.test(pathname)) return ''
  const alt = (node.getAttribute?.('alt') ?? '').replace(/[\[\]\n]+/g, ' ').trim()
  imageState.count++
  return `![${alt}](${url})`
}

function absolute(href: string | null | undefined, base: string): string {
  if (!href) return ''
  const value = href.trim()
  if (!value || value.startsWith('#') || /^(javascript|data|mailto|tel):/i.test(value)) return ''
  try {
    return new URL(value, base).toString()
  } catch {
    return ''
  }
}

function children(node: Node_, base: string, ctx: Ctx): string {
  let out = ''
  for (const child of Array.from(node.childNodes)) out += walk(child, base, ctx)
  return out
}

function walk(node: Node_, base: string, ctx: Ctx): string {
  if (node.nodeType === 3) {
    const text = node.textContent ?? ''
    return ctx.pre ? text : text.replace(/\s+/g, ' ')
  }
  if (node.nodeType !== 1) return ''
  const tag = node.nodeName.toLowerCase()
  if (
    SKIP.has(tag) ||
    node.getAttribute?.('aria-hidden') === 'true' ||
    (node.getAttribute?.('hidden') !== null && node.getAttribute?.('hidden') !== undefined)
  ) {
    return ''
  }
  switch (tag) {
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const text = inline(node, base)
      return text ? `\n\n${'#'.repeat(Number(tag[1]))} ${text}\n\n` : ''
    }
    case 'br':
      return '\n'
    case 'hr':
      return '\n\n---\n\n'
    case 'strong':
    case 'b': {
      const text = children(node, base, ctx).trim()
      return text ? `**${text}**` : ''
    }
    case 'em':
    case 'i': {
      const text = children(node, base, ctx).trim()
      return text ? `*${text}*` : ''
    }
    case 'a': {
      const text = children(node, base, ctx).replace(/\s+/g, ' ').trim()
      const href = absolute(node.getAttribute?.('href'), base)
      if (!text) return ''
      return href ? `[${text}](${href})` : text
    }
    case 'img': {
      const picture = pageImage(node, base)
      if (picture) return `\n\n${picture}\n\n`
      const alt = (node.getAttribute?.('alt') ?? '').trim()
      return alt ? `[image: ${alt}]` : ''
    }
    case 'code': {
      const text = node.textContent ?? ''
      return ctx.pre ? text : text.trim() ? `\`${text.replace(/\s+/g, ' ').trim()}\`` : ''
    }
    case 'pre': {
      const text = (node.textContent ?? '').replace(/\n+$/, '')
      return text.trim() ? `\n\n\`\`\`\n${text}\n\`\`\`\n\n` : ''
    }
    case 'blockquote': {
      const text = tidy(children(node, base, ctx))
      return text
        ? `\n\n${text
            .split('\n')
            .map((l) => `> ${l}`)
            .join('\n')}\n\n`
        : ''
    }
    case 'ul':
    case 'ol': {
      let index = 0
      let out = '\n'
      for (const li of Array.from(node.childNodes)) {
        if (li.nodeName.toLowerCase() !== 'li') continue
        index++
        const marker = tag === 'ol' ? `${index}. ` : '- '
        const body = tidy(children(li, base, { list: ctx.list + 1, pre: false }))
        if (!body) continue
        const pad = ' '.repeat(marker.length)
        out += `${'  '.repeat(ctx.list)}${marker}${body.split('\n').join(`\n${'  '.repeat(ctx.list)}${pad}`)}\n`
      }
      return ctx.list ? out : `${out}\n`
    }
    case 'table':
      return renderTable(node, base)
    case 'li':
      return `\n- ${tidy(children(node, base, ctx))}\n`
    default:
      break
  }
  const body = children(node, base, ctx)
  return BLOCK.has(tag) || tag === 'tr' ? `\n\n${body}\n\n` : body
}

function renderTable(table: Node_, base: string): string {
  const rows: string[][] = []
  const collect = (node: Node_) => {
    for (const child of Array.from(node.childNodes)) {
      const name = child.nodeName.toLowerCase()
      if (name === 'tr') {
        const cells: string[] = []
        for (const cell of Array.from(child.childNodes)) {
          const cn = cell.nodeName.toLowerCase()
          if (cn === 'td' || cn === 'th') cells.push(tidy(children(cell, base, { list: 0, pre: false })))
        }
        if (cells.some(Boolean)) rows.push(cells)
      } else if (name === 'thead' || name === 'tbody' || name === 'tfoot') {
        collect(child)
      }
    }
  }
  collect(table)
  if (rows.length === 0) return ''
  // never two things side by side: the table only places the text (old pages, the comments of Hacker News)
  if (rows.every((r) => r.filter(Boolean).length === 1)) {
    const parts = rows.map((r) => r.join(''))
    // rows of several paragraphs are posts: where one ends must be seen
    return `\n\n${parts.join(parts.some((p) => p.includes('\n')) ? '\n\n---\n\n' : '\n\n')}\n\n`
  }
  const width = Math.max(...rows.map((r) => r.length))
  const inLine = (cell = '') => cell.replace(/\n+/g, ' ').replace(/\|/g, '\\|')
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => inLine(r[i])).join(' | ')} |`
  const out = [line(rows[0]), `| ${Array(width).fill('---').join(' | ')} |`, ...rows.slice(1).map(line)]
  return `\n\n${out.join('\n')}\n\n`
}

export function htmlFragmentToMarkdown(html: string, baseUrl: string): string {
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`)
  return tidy(walk(document.body as unknown as Node_, baseUrl, { list: 0, pre: false }))
}

export interface ExtractedPage {
  title: string
  markdown: string
}

/**
 * HTML page → title + Markdown. Readability picks the article; when it finds almost nothing
 * (docs, forums, listings, tables) the whole body is converted without nav, header and footer.
 */
/** On a page with many links an "article" smaller than this share of the page text is probably one item of a list */
const LISTING_ARTICLE_SHARE = 0.25

export function extractPage(source: string, baseUrl: string, options: { images?: boolean } = {}): ExtractedPage {
  const before = imageState
  try {
    return extract(source, baseUrl, options.images === true)
  } finally {
    imageState = before
  }
}

function extract(source: string, baseUrl: string, images: boolean): ExtractedPage {
  // a bare fragment (an RFC is one <pre> with no <html> or <body>) would become the document element itself
  const html = /<(html|body)[\s>]/i.test(source) ? source : `<html><body>${source}</body></html>`
  const { document } = parseHTML(html)
  const discussion = readDiscussion(document as never, baseUrl, htmlFragmentToMarkdown)
  if (discussion) return discussion
  const docTitle = document.querySelector('title')?.textContent?.trim() || ''

  let article: { title?: string | null; content?: string | null } | null = null
  try {
    // Readability changes the document, so give it a copy
    const copy = parseHTML(html).document
    article = new Readability(copy as unknown as Document, { charThreshold: 200 }).parse()
  } catch {
    article = null
  }
  imageState = { on: images, count: 0 }
  const articleMd = article?.content ? htmlFragmentToMarkdown(article.content, baseUrl) : ''
  imageState = { on: images, count: 0 }

  let markdown = articleMd
  // A listing (front page, feed, search results) has no single article: Readability then takes one
  // item and drops the rest. Compare with the whole page text before trusting it.
  const bodyText = (document.body?.textContent ?? '').replace(/\s+/g, ' ').length
  const linkHeavy = document.querySelectorAll('a[href]').length > 40
  if (articleMd.length < 400 || (linkHeavy && articleMd.length < bodyText * LISTING_ARTICLE_SHARE)) {
    for (const el of Array.from(document.querySelectorAll('nav, header, footer, aside, [role="navigation"]'))) {
      el.remove()
    }
    // a bare fragment (an RFC is one <pre> with no <html> or <body>) has no body element
    const bodyMd = htmlFragmentToMarkdown(
      document.body?.innerHTML ?? document.documentElement?.innerHTML ?? html,
      baseUrl
    )
    if (bodyMd.length > articleMd.length * (articleMd.length < 400 ? 1 : 2)) markdown = bodyMd
  }
  markdown = withDescription(tidyTranscript(markdown), metaDescription(document))
  return { title: article?.title?.trim() || docTitle, markdown }
}

/** What the page says about itself in its head (`description`, or `og:description`) */
function metaDescription(document: {
  querySelector: (s: string) => { getAttribute(n: string): string | null } | null
}) {
  const pick = (selector: string) =>
    document.querySelector(selector)?.getAttribute('content')?.replace(/\s+/g, ' ').trim()
  return pick('meta[name="description"]') || pick('meta[property="og:description"]') || ''
}

/** The text of a page outside its links, images and the marks of Markdown: what is left when the menus are not counted */
export function proseLength(markdown: string): number {
  return markdown.replace(/!?\[[^\]]*\]\([^)]*\)/g, '').replace(/[-*#>|\s]/g, '').length
}

/** A page whose text is not in its HTML (it is drawn by scripts, or is a video) often has the one thing it says in its head */
const LITTLE_PROSE = 600
function withDescription(markdown: string, description: string): string {
  if (!description || proseLength(markdown) >= LITTLE_PROSE) return markdown
  const start = description.slice(0, 40).toLowerCase()
  if (markdown.toLowerCase().includes(start)) return markdown
  return `${description}\n\n${markdown}`.trim()
}

const LINK_ONLY_ITEM = /^\s*[-*]\s*\[([^\]]*)\]\([^)]*\)\s*$/
/**
 * A page with scarcely any text of its own: an empty shell, or a shell with the menus of the site around it (a page whose
 * text is drawn by scripts after it loads). A list of long headlines (a front page) is not one: that is the page's text.
 */
export function isShellLike(markdown: string): boolean {
  if (proseLength(markdown) >= 400) return false
  const labels = markdown
    .split('\n')
    .map((line) => LINK_ONLY_ITEM.exec(line)?.[1])
    .filter((label): label is string => label !== undefined)
  if (labels.length < 3) return true
  return labels.reduce((n, label) => n + label.length, 0) / labels.length < 28
}

const TIME_STAMP = /^\d{1,2}:\d{2}(?::\d{2})?$/
/**
 * The transcript of a talk is drawn as a stamp ("00:05") and a few words under it, again and again, so most of its lines
 * are stamps. The words are joined into paragraphs, each with the stamp it began at: "[00:05] Thank you…".
 */
export function tidyTranscript(markdown: string): string {
  const blocks = markdown.split(/\n{2,}/)
  const stamps = blocks.filter((b) => TIME_STAMP.test(b.trim())).length
  if (stamps < 10 || stamps < blocks.length * 0.3) return markdown
  const out: string[] = []
  let paragraph = ''
  let began = ''
  let stamp = ''
  const flush = () => {
    if (paragraph) out.push(began ? `[${began}] ${paragraph}` : paragraph)
    paragraph = ''
    began = ''
  }
  for (const block of blocks) {
    const text = block.trim()
    if (!text) continue
    if (TIME_STAMP.test(text)) {
      stamp = text
      continue
    }
    // a heading, a list, a table, a quote or a code block is not the speech
    if (/^(#{1,6}\s|[-*]\s|\||>|```)/.test(text) || text.includes('\n')) {
      flush()
      out.push(text)
      continue
    }
    if (!paragraph) began = stamp
    paragraph += (paragraph ? ' ' : '') + text
    if (paragraph.length > 700 && /[.!?]$/.test(text)) flush()
  }
  flush()
  return out.join('\n\n')
}
