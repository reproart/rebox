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
