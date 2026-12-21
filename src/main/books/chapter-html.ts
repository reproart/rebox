import path from 'node:path/posix'
import { parseHTML } from 'linkedom'
import { type Book, chapterHtml, chapterText } from './epub'

/**
 * A chapter made safe to show: only the tags and attributes a book needs, no scripts, styles, forms or frames, links
 * that lead only to a place of the book or to a site, pictures read out of the book as data (nothing is loaded from the
 * web). The page draws it with its own type.
 */

const KEEP = new Set([
  'p',
  'div',
  'span',
  'section',
  'article',
  'aside',
  'header',
  'footer',
  'main',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'blockquote',
  'pre',
  'code',
  'em',
  'i',
  'strong',
  'b',
  'u',
  's',
  'sub',
  'sup',
  'small',
  'cite',
  'q',
  'mark',
  'abbr',
  'br',
  'hr',
  'a',
  'img',
  'figure',
  'figcaption',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'caption',
  'ruby',
  'rt',
  'rp',
])
/** removed with everything in them */
const DROP = new Set([
  'script',
  'style',
  'head',
  'math',
  'iframe',
  'object',
  'embed',
  'audio',
  'video',
  'canvas',
  'form',
  'input',
  'button',
  'select',
  'textarea',
  'link',
  'meta',
  'template',
  'nav',
  'noscript',
])
const IMAGE_MAX_BYTES = 2_500_000
const SAFE_ID = /^[\w:.-]{1,100}$/

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escAttr = (s: string) => esc(s).replace(/"/g, '&quot;')

export interface RenderedChapter {
  html: string
  /** the chapter of a book that is not an EPUB (a PDF): Markdown, drawn by the page; `html` is empty then */
  markdown?: string
  title: string
}

export async function renderChapter(book: Book, index: number): Promise<RenderedChapter> {
  if (book.markdown)
    return { html: '', markdown: book.markdown[index] ?? '', title: book.info.chapters[index]?.title ?? '' }
  const item = book.spine[index]
  const source = await chapterHtml(book, index)
  const { document } = parseHTML(source)
  const body = document.body ?? document.documentElement
  const spineIndex = new Map(book.spine.map((s, i) => [s.href, i]))

  // the pictures first: reading them is asynchronous
  const pictures = new Map<string, string>()
  await Promise.all(
    Array.from(body.querySelectorAll('img, svg image')).map(async (img) => {
      const src = img.getAttribute('src') ?? img.getAttribute('xlink:href') ?? img.getAttribute('href') ?? ''
      if (!src || /^[a-z]+:/i.test(src)) return
      const file = path.normalize(path.join(path.dirname(item.href), decodeURI(src.split('#')[0]))).replace(/^\/+/, '')
      if (pictures.has(file)) return
      const entry = book.byPath.get(file)
      const type = entry?.type || ''
      if (!/^image\/(jpeg|png|gif|webp)$/i.test(type)) return
      const bytes = await book.files.read(file)
      if (bytes && bytes.length <= IMAGE_MAX_BYTES)
        pictures.set(file, `data:${type};base64,${bytes.toString('base64')}`)
    })
  )

  const fileOf = (src: string) =>
    path.normalize(path.join(path.dirname(item.href), decodeURI(src.split('#')[0]))).replace(/^\/+/, '')

  const out = (node: Node): string => {
    if (node.nodeType === 3) return esc(node.nodeValue ?? '')
    if (node.nodeType !== 1) return ''
    const el = node as Element
    const tag = el.tagName.toLowerCase()
    if (DROP.has(tag)) return ''
    // a cover page or a full-page picture is often an svg that holds one image: it is shown as a picture
    if (tag === 'svg') {
      return Array.from(el.querySelectorAll('image'))
        .map((image) => {
          const src = image.getAttribute('xlink:href') ?? image.getAttribute('href') ?? ''
          const data = pictures.get(fileOf(src))
          return data ? `<img src="${data}" alt="">` : ''
        })
        .join('')
    }
    const inner = () => Array.from(el.childNodes).map(out).join('')
    if (!KEEP.has(tag)) return inner()
    const id = el.getAttribute('id')
    const idAttr = id && SAFE_ID.test(id) ? ` id="bk-${escAttr(id)}"` : ''
    if (tag === 'br' || tag === 'hr') return `<${tag}${idAttr}>`
    if (tag === 'img') {
      const src = el.getAttribute('src') ?? ''
      const file = path.normalize(path.join(path.dirname(item.href), decodeURI(src.split('#')[0]))).replace(/^\/+/, '')
      const data = pictures.get(file)
      const alt = el.getAttribute('alt') ?? ''
      return data ? `<img src="${data}" alt="${escAttr(alt)}"${idAttr}>` : alt ? `<em>[${esc(alt)}]</em>` : ''
    }
    if (tag === 'a') {
      const href = (el.getAttribute('href') ?? '').trim()
      if (/^https?:\/\//i.test(href)) return `<a href="${escAttr(href)}" data-ext="1"${idAttr}>${inner()}</a>`
      if (href.startsWith('#')) return `<a data-frag="${escAttr(href.slice(1))}"${idAttr}>${inner()}</a>`
      if (href && !/^[a-z][a-z0-9+.-]*:/i.test(href)) {
        const file = path
          .normalize(path.join(path.dirname(item.href), decodeURI(href.split('#')[0])))
          .replace(/^\/+/, '')
        const chapter = spineIndex.get(file)
        const frag = href.includes('#') ? href.split('#')[1] : ''
        if (chapter !== undefined) {
          return `<a data-chapter="${chapter}"${frag ? ` data-frag="${escAttr(frag)}"` : ''}${idAttr}>${inner()}</a>`
        }
      }
      return idAttr ? `<span${idAttr}>${inner()}</span>` : inner()
    }
    let extra = ''
    if (tag === 'td' || tag === 'th') {
      for (const name of ['colspan', 'rowspan']) {
        const n = Number.parseInt(el.getAttribute(name) ?? '', 10)
        if (n > 1 && n < 100) extra += ` ${name}="${n}"`
      }
    }
    if (tag === 'ol') {
      const start = Number.parseInt(el.getAttribute('start') ?? '', 10)
      if (Number.isFinite(start)) extra += ` start="${start}"`
    }
    return `<${tag}${idAttr}${extra}>${inner()}</${tag}>`
  }

  const html = Array.from(body.childNodes).map(out).join('')
  const title = book.info.chapters[index]?.title || ''
  return { html, title }
}

export interface BookHit {
  chapter: number
  chapterTitle: string
  /** which of the places in this chapter it is (0 is the first): the reader goes to that one */
  nth: number
  /** the words around the place, with the found words in it */
  snippet: string
}

/** The places of a word or phrase in the whole book (case does not matter), chapter by chapter */
export async function searchBook(book: Book, query: string, limit = 50): Promise<BookHit[]> {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return []
  const hits: BookHit[] = []
  for (let i = 0; i < book.spine.length && hits.length < limit; i++) {
    const text = await chapterText(book, i)
    const lower = text.toLocaleLowerCase()
    // a letter that changes its length in lower case would move the places: that chapter is not searched
    if (lower.length !== text.length) continue
    let nth = 0
    for (
      let at = lower.indexOf(needle);
      at !== -1 && hits.length < limit;
      at = lower.indexOf(needle, at + needle.length)
    ) {
      const from = Math.max(0, at - 60)
      const to = Math.min(text.length, at + needle.length + 80)
      hits.push({
        chapter: i,
        nth: nth++,
        chapterTitle: book.info.chapters[i]?.title ?? '',
        snippet: `${from > 0 ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ')}${to < text.length ? '…' : ''}`,
      })
    }
  }
  return hits
}
