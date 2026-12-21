import path from 'node:path/posix'
import { DOMParser, parseHTML } from 'linkedom'
import { openZipBuffer, type ZipFiles } from './zip-reader'

/** An EPUB opened for reading: its details, its contents and its chapters (the files of its spine) */

export interface BookTocEntry {
  level: number
  title: string
  /** the index of the chapter it leads to */
  chapter: number
  /** the place in that chapter (an id), when it is not the start */
  frag?: string
}

export interface BookChapterInfo {
  index: number
  title: string
  /** letters of text: the weight of the chapter in the whole book */
  chars: number
}

export interface BookInfo {
  title: string
  author: string
  language: string
  /** the cover as a small data address (made where the book is opened); empty when the book has none */
  cover: string
  toc: BookTocEntry[]
  chapters: BookChapterInfo[]
  /** a book with a protection (DRM) cannot be read */
  drm: boolean
}

interface ManifestItem {
  id: string
  /** the path of the file inside the zip */
  href: string
  type: string
  properties: string
}

export interface Book {
  info: BookInfo
  files: ZipFiles
  manifest: Map<string, ManifestItem>
  byPath: Map<string, ManifestItem>
  /** the spine: the chapters, in reading order */
  spine: ManifestItem[]
  /** the text of each chapter, made when first needed */
  texts: (string | undefined)[]
  /** the cover as it is in the file, or null: `info.cover` is made of it where the book is opened */
  coverBytes?: { bytes: Buffer; type: string } | null
  /** a book that is not an EPUB (a PDF) has its chapters as Markdown, ready: they are shown as they are */
  markdown?: string[]
}

const xml = (text: string) => new DOMParser().parseFromString(text, 'text/xml') as unknown as Document
const attr = (el: Element | null | undefined, name: string) => el?.getAttribute(name) ?? ''
const norm = (p: string) => path.normalize(p).replace(/^\/+/, '')
/** the path of `href` as seen from the file `from` (both inside the zip), without the place in it */
const resolve = (from: string, href: string) => norm(path.join(path.dirname(from), decodeURI(href.split('#')[0])))

function textOf(el: Element | null | undefined): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function all(doc: Document | Element, tag: string): Element[] {
  return Array.from(doc.getElementsByTagName(tag))
}

/** Every element below `root` (linkedom does not answer `getElementsByTagName("*")` for an XML document) */
function descendants(root: Document | Element): Element[] {
  const out: Element[] = []
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 1) {
        out.push(child as Element)
        walk(child)
      }
    }
  }
  walk(root)
  return out
}

/** The elements with this local name, whatever their prefix ("dc:title" and "title") */
function byLocalName(root: Document | Element, name: string): Element[] {
  return descendants(root).filter((e) => (e.localName || e.tagName).split(':').pop() === name)
}

export async function openEpub(buffer: Buffer): Promise<Book> {
  const files = await openZipBuffer(buffer)
  const containerBytes = await files.read('META-INF/container.xml')
  if (!containerBytes) throw new Error('This is not an EPUB (no META-INF/container.xml)')
  const container = xml(containerBytes.toString('utf8'))
  const rootPath = norm(attr(all(container, 'rootfile')[0], 'full-path'))
  const opfBytes = rootPath ? await files.read(rootPath) : null
  if (!opfBytes) throw new Error('The book has no package file')
  const opf = xml(opfBytes.toString('utf8'))

  const manifest = new Map<string, ManifestItem>()
  const byPath = new Map<string, ManifestItem>()
  for (const item of byLocalName(opf, 'item')) {
    const id = attr(item, 'id')
    const href = attr(item, 'href')
    if (!id || !href) continue
    const entry: ManifestItem = {
      id,
      href: resolve(rootPath, href),
      type: attr(item, 'media-type'),
      properties: attr(item, 'properties'),
    }
    manifest.set(id, entry)
    byPath.set(entry.href, entry)
  }
  const spine: ManifestItem[] = []
  const spineEl = byLocalName(opf, 'spine')[0]
  for (const ref of byLocalName(opf, 'itemref')) {
    if (attr(ref, 'linear') === 'no') continue
    const item = manifest.get(attr(ref, 'idref'))
    if (item && /x?html/i.test(item.type) && files.has(item.href)) spine.push(item)
  }
  if (spine.length === 0) throw new Error('The book has no chapters to read')

  const meta = (name: string) => textOf(byLocalName(opf, name)[0])
  const encryption = await files.read('META-INF/encryption.xml')
  // fonts are only obfuscated (that is no protection); anything else that is encrypted is DRM
  const drm =
    !!encryption &&
    byLocalName(xml(encryption.toString('utf8')), 'EncryptionMethod').some(
      (m) => !/fontobfuscation|embedding/i.test(attr(m, 'Algorithm'))
    )

  const book: Book = {
    info: {
      title: meta('title'),
      author: meta('creator'),
      language: meta('language'),
      cover: '',
      toc: [],
      chapters: [],
      drm,
    },
    files,
    manifest,
    byPath,
    spine,
    texts: new Array(spine.length).fill(undefined),
  }
  if (drm) return book

  // chapters: their weights, and titles taken from the contents or from the first heading
  const spineIndex = new Map(spine.map((s, i) => [s.href, i]))
  book.info.toc = await readToc(book, spineEl, spineIndex)
  const firstTocTitle = new Map<number, string>()
  for (const e of book.info.toc) if (!e.frag && !firstTocTitle.has(e.chapter)) firstTocTitle.set(e.chapter, e.title)
  for (let i = 0; i < spine.length; i++) {
    const text = await chapterText(book, i)
    book.info.chapters.push({
      index: i,
      title: firstTocTitle.get(i) ?? headingOf(await chapterHtml(book, i)) ?? '',
      chars: text.length,
    })
  }
  // no contents in the book: its chapters are the contents
  if (book.info.toc.length === 0) {
    book.info.toc = book.info.chapters
      .map((c) => ({ level: 1, title: c.title || `${c.index + 1}`, chapter: c.index }))
      .filter((_, i) => book.info.chapters.length > 1 || i === 0)
  }
  book.coverBytes = await coverOf(book, opf)
  return book
}

async function readToc(
  book: Book,
  spineEl: Element | undefined,
  spineIndex: Map<string, number>
): Promise<BookTocEntry[]> {
  const out: BookTocEntry[] = []
  const add = (level: number, title: string, from: string, href: string) => {
    if (!title || !href) return
    const target = resolve(from, href)
    const chapter = spineIndex.get(target)
    if (chapter === undefined) return
    const frag = href.includes('#') ? decodeURI(href.split('#')[1]) : ''
    out.push({ level, title, chapter, ...(frag ? { frag } : {}) })
  }
  // EPUB 3: a nav document
  const nav = [...book.manifest.values()].find((m) => /\bnav\b/.test(m.properties))
  if (nav) {
    const bytes = await book.files.read(nav.href)
    if (bytes) {
      const { document } = parseHTML(bytes.toString('utf8'))
      const navEl =
        Array.from(document.querySelectorAll('nav')).find((n) => /toc/.test(n.getAttribute('epub:type') ?? '')) ??
        document.querySelector('nav')
      const walk = (list: Element | null, level: number) => {
        if (!list) return
        for (const li of Array.from(list.children).filter((c) => c.tagName.toLowerCase() === 'li')) {
          const a = Array.from(li.children).find((c) => ['a', 'span'].includes(c.tagName.toLowerCase()))
          if (a) add(level, textOf(a), nav.href, a.getAttribute('href') ?? '')
          for (const sub of Array.from(li.children).filter((c) => ['ol', 'ul'].includes(c.tagName.toLowerCase()))) {
            walk(sub, level + 1)
          }
        }
      }
      walk(navEl?.querySelector('ol, ul') ?? null, 1)
    }
  }
  if (out.length > 0) return out
  // EPUB 2: an NCX file
  const ncxId = attr(spineEl, 'toc')
  const ncx =
    (ncxId ? book.manifest.get(ncxId) : undefined) ?? [...book.manifest.values()].find((m) => /dtbncx/.test(m.type))
  if (ncx) {
    const bytes = await book.files.read(ncx.href)
    if (bytes) {
      const doc = xml(bytes.toString('utf8'))
      const walk = (parent: Element, level: number) => {
        for (const point of Array.from(parent.children).filter((c) => c.tagName.split(':').pop() === 'navPoint')) {
          const label = byLocalName(point, 'text')[0]
          const content = byLocalName(point, 'content')[0]
          add(level, textOf(label), ncx.href, attr(content, 'src'))
          walk(point, level + 1)
        }
      }
      const map = byLocalName(doc, 'navMap')[0]
      if (map) walk(map, 1)
    }
  }
  return out
}

/** The cover picture of an EPUB as it is in the file (any size: it is made small where it is shown, see books-ipc.ts) */
async function coverOf(book: Book, opf: Document): Promise<{ bytes: Buffer; type: string } | null> {
  const items = [...book.manifest.values()]
  let cover = items.find((m) => /\bcover-image\b/.test(m.properties))
  if (!cover) {
    const id = attr(
      byLocalName(opf, 'meta').find((m) => attr(m, 'name') === 'cover'),
      'content'
    )
    cover = id ? book.manifest.get(id) : undefined
  }
  if (!cover) cover = items.find((m) => /^image\//.test(m.type) && /cover/i.test(m.id + m.href))
  if (!cover || !/^image\/(jpeg|png|gif|webp)$/i.test(cover.type)) return null
  const bytes = await book.files.read(cover.href)
  return bytes ? { bytes, type: cover.type } : null
}

export async function chapterHtml(book: Book, index: number): Promise<string> {
  const item = book.spine[index]
  const bytes = item ? await book.files.read(item.href) : null
  return bytes ? bytes.toString('utf8') : ''
}

function headingOf(html: string): string | undefined {
  const { document } = parseHTML(html)
  const h = document.querySelector('h1, h2, h3, title')
  return textOf(h) || undefined
}

/** The plain text of a chapter (the weight of it, and what the search looks through) */
export async function chapterText(book: Book, index: number): Promise<string> {
  const cached = book.texts[index]
  if (cached !== undefined) return cached
  const { document } = parseHTML(await chapterHtml(book, index))
  for (const el of Array.from(document.querySelectorAll('script, style, head'))) el.remove()
  // a line break at the end of each block, so that words of two paragraphs are not glued
  for (const el of Array.from(document.querySelectorAll('p, div, li, h1, h2, h3, h4, h5, h6, br, tr, blockquote'))) {
    el.append(document.createTextNode('\n'))
  }
  const text = (document.body?.textContent ?? '')
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
  book.texts[index] = text
  return text
}

export interface EpubMeta {
  title: string
  author: string
  /** the cover's bytes and type, or null when the book has none */
  cover: { bytes: Buffer; type: string } | null
}

/** The title, the author and the cover of an EPUB, read from its package file only (the chapters are not read) */
export async function readEpubMeta(files: ZipFiles): Promise<EpubMeta> {
  const containerBytes = await files.read('META-INF/container.xml')
  if (!containerBytes) throw new Error('This is not an EPUB (no META-INF/container.xml)')
  const rootPath = norm(attr(all(xml(containerBytes.toString('utf8')), 'rootfile')[0], 'full-path'))
  const opfBytes = rootPath ? await files.read(rootPath) : null
  if (!opfBytes) throw new Error('The book has no package file')
  const opf = xml(opfBytes.toString('utf8'))
  const items = byLocalName(opf, 'item').map((item) => ({
    id: attr(item, 'id'),
    href: resolve(rootPath, attr(item, 'href')),
    type: attr(item, 'media-type'),
    properties: attr(item, 'properties'),
  }))
  const meta = (name: string) => textOf(byLocalName(opf, name)[0])
  let cover = items.find((m) => /\bcover-image\b/.test(m.properties))
  if (!cover) {
    const id = attr(
      byLocalName(opf, 'meta').find((m) => attr(m, 'name') === 'cover'),
      'content'
    )
    cover = items.find((m) => m.id === id)
  }
  if (!cover) cover = items.find((m) => /^image\//.test(m.type) && /cover/i.test(m.id + m.href))
  let image: EpubMeta['cover'] = null
  if (cover && /^image\/(jpeg|png|gif|webp)$/i.test(cover.type)) {
    const bytes = await files.read(cover.href)
    if (bytes) image = { bytes, type: cover.type }
  }
  return { title: meta('title'), author: meta('creator'), cover: image }
}
