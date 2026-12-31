import { rankTexts } from '@shared/search'
/** Pure helpers of the reading mode (see DocumentReader): the list of headings, the search in the drawn text, the sizes of type */

export type DocHeading = { level: number; text: string }

/** The headings of a Markdown text (`#`…`######`), in order, not those inside code blocks or in the front matter */
export function documentHeadings(text: string): DocHeading[] {
  const out: DocHeading[] = []
  let fence = ''
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  let i = 0
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, n) => n > 0 && l.trim() === '---')
    if (end > 0) i = end + 1
  }
  for (; i < lines.length; i++) {
    const line = lines[i]
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && /^\s{0,3}[`~]+\s*$/.test(line)) fence = ''
      continue
    }
    if (mark) {
      fence = mark
      continue
    }
    const m = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (!m) continue
    const heading = m[2]
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // links and pictures: their text
      .replace(/[*_`~]/g, '')
      .trim()
    if (heading) out.push({ level: m[1].length, text: heading })
  }
  return out
}

/** The place of each match of `query` (case does not matter) in the text nodes under `root`, as ranges */
export function collectMatches(root: Node, query: string): Range[] {
  const needle = query.toLocaleLowerCase()
  if (!needle) return []
  const doc = root.ownerDocument ?? document
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const ranges: Range[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const hay = (node.nodeValue ?? '').toLocaleLowerCase()
    // a letter that changes its length in lower case would move the places: such a node is not searched
    if (hay.length !== (node.nodeValue ?? '').length) continue
    for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + needle.length)) {
      const r = doc.createRange()
      r.setStart(node, at)
      r.setEnd(node, at + needle.length)
      ranges.push(r)
    }
  }
  return ranges
}

/** The text under `root` as one string, and the way from a place in it back to the page */
function drawnText(root: Node) {
  const doc = root.ownerDocument ?? document
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: { node: Node; from: number }[] = []
  let text = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push({ node, from: text.length })
    // the words of two paragraphs are not one word
    text += `${node.nodeValue ?? ''}\n`
  }
  const place = (at: number) => {
    let i = nodes.length - 1
    while (i > 0 && nodes[i].from > at) i--
    return { node: nodes[i].node, offset: Math.min(at - nodes[i].from, nodes[i].node.nodeValue?.length ?? 0) }
  }
  const range = (at: number, length: number) => {
    const r = doc.createRange()
    const start = place(at)
    const end = place(at + length - 1)
    r.setStart(start.node, start.offset)
    r.setEnd(end.node, Math.min(end.offset + 1, end.node.nodeValue?.length ?? 0))
    return r
  }
  return { text, range }
}

/** The place of each match of `pattern` in the text under `root`; a match may run over several text nodes */
export function rangesOf(root: Node, pattern: RegExp): Range[] {
  const { text, range } = drawnText(root)
  return [...text.matchAll(pattern)].filter((m) => m[0]).map((m) => range(m.index, m[0].length))
}

/** The sentence under `root` that has most of the words of `statement`; none when nothing comes near it */
export function nearestSentence(root: Node, statement: string): Range | undefined {
  const { text, range } = drawnText(root)
  const sentences = [...text.matchAll(/[^.!?…]+[.!?…]*/g)]
    .map((m) => ({ at: m.index + (/^\s*/.exec(m[0])?.[0].length ?? 0), text: m[0].trim() }))
    .filter((s) => s.text.length > 15)
  const [best] = rankTexts(
    sentences.map((s) => s.text),
    statement,
    () => 0,
    0
  )
  if (!best || best.score < 0.25) return undefined
  const { at, text: found } = sentences[best.index]
  return range(at, found.length)
}

/** The browser marks the places under a name of its own (see static/index.css); the page itself is not changed */
export function paintAs(name: string, ranges: Range[]) {
  const api = highlights()
  const Highlight = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
  if (!api || !Highlight) return
  if (ranges.length === 0) api.delete(name)
  else api.set(name, new Highlight(...ranges))
}

type HighlightApi = { set: (name: string, h: unknown) => void; delete: (name: string) => void }
const highlights = (): HighlightApi | undefined =>
  typeof CSS !== 'undefined' ? (CSS as unknown as { highlights?: HighlightApi }).highlights : undefined

/** The browser marks what a search found, the current match stronger; the page itself is not changed */
export function paint(all: Range[], current: Range | undefined) {
  paintAs('reader-search', all)
  paintAs('reader-search-current', current ? [current] : [])
}

/** The sizes of type the reader offers, in px; 17 is where it starts */
export const READER_FONT_SIZES = [14, 15, 16, 17, 18, 20, 22, 24, 28] as const
export const READER_FONT_DEFAULT = 17

/** The size one step up or down from `current` (the nearest offered one when it is not on the list) */
export function stepFontSize(current: number, dir: -1 | 1): number {
  const sizes = READER_FONT_SIZES
  let nearest = 0
  for (let i = 1; i < sizes.length; i++) {
    if (Math.abs(sizes[i] - current) < Math.abs(sizes[nearest] - current)) nearest = i
  }
  return sizes[Math.min(sizes.length - 1, Math.max(0, nearest + dir))]
}

/** The automatic size of type: follows the width of the window, between 14 and 26 px (17 at 1400 px) */
export const READER_FONT_AUTO_CSS = 'clamp(14px, 1.2vw, 26px)'
