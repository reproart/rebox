/**
 * Places in the text of a book chapter that survive being drawn again: a highlight is kept as the words it covers and a
 * little of the text before and after them, and found again in the drawn chapter by those words. (The offsets of a drawn
 * page change with the type, so they are not kept.)
 */

export interface TextAnchor {
  /** the words of the place, as they stand in the chapter's text */
  text: string
  prefix: string
  suffix: string
}

const CONTEXT = 32

interface Piece {
  node: Text
  start: number
}

/** All the text under `root` as one string, and where each text node begins in it */
function indexOf(root: Node): { full: string; pieces: Piece[] } {
  const doc = root.ownerDocument ?? document
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const pieces: Piece[] = []
  let full = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    pieces.push({ node: node as Text, start: full.length })
    full += node.nodeValue ?? ''
  }
  return { full, pieces }
}

/** Where in the full text a point of the page is (a node and an offset in it) */
function offsetOf(pieces: Piece[], node: Node, offset: number): number | null {
  if (node.nodeType === 3) {
    const piece = pieces.find((p) => p.node === node)
    return piece ? piece.start + offset : null
  }
  // a point between elements: it is the start of the first text after it
  const child = node.childNodes[offset]
  if (child) {
    const first = pieces.find((p) => child === p.node || child.contains(p.node))
    if (first) return first.start
  }
  const last = [...pieces].reverse().find((p) => node.contains(p.node))
  return last ? last.start + (last.node.nodeValue ?? '').length : null
}

/** The anchor of what a range covers inside `root`, or null when the range is not in it or covers nothing */
export function anchorOf(root: Node, range: Range): TextAnchor | null {
  if (!root.contains(range.commonAncestorContainer)) return null
  const { full, pieces } = indexOf(root)
  const from = offsetOf(pieces, range.startContainer, range.startOffset)
  const to = offsetOf(pieces, range.endContainer, range.endOffset)
  if (from === null || to === null || to <= from) return null
  const text = full.slice(from, to)
  if (!text.trim()) return null
  return { text, prefix: full.slice(Math.max(0, from - CONTEXT), from), suffix: full.slice(to, to + CONTEXT) }
}

/** The range an anchor stands for in the chapter now drawn under `root`, or null when its words are not there */
export function rangeFor(root: Node, anchor: TextAnchor): Range | null {
  const { full, pieces } = indexOf(root)
  let start = full.indexOf(anchor.prefix + anchor.text + anchor.suffix)
  if (start !== -1) start += anchor.prefix.length
  else {
    // the context changed (the text was edited, or the chapter reads a little differently): the words that match best
    let best = -1
    let bestScore = -1
    for (let at = full.indexOf(anchor.text); at !== -1; at = full.indexOf(anchor.text, at + 1)) {
      let score = 0
      for (let i = 1; i <= anchor.prefix.length && full[at - i] === anchor.prefix[anchor.prefix.length - i]; i++)
        score++
      for (let i = 0; i < anchor.suffix.length && full[at + anchor.text.length + i] === anchor.suffix[i]; i++) score++
      if (score > bestScore) {
        best = at
        bestScore = score
      }
    }
    start = best
  }
  if (start === -1) return null
  const end = start + anchor.text.length
  const locate = (offset: number, atEnd: boolean) => {
    for (const p of pieces) {
      const length = p.node.nodeValue?.length ?? 0
      if (offset < p.start + length || (atEnd && offset === p.start + length))
        return { node: p.node, offset: offset - p.start }
    }
    return null
  }
  const a = locate(start, false)
  const b = locate(end, true)
  if (!a || !b) return null
  const doc = root.ownerDocument ?? document
  const range = doc.createRange()
  range.setStart(a.node, a.offset)
  range.setEnd(b.node, b.offset)
  return range
}

/** Whether a point (a node and an offset) is inside a range */
export function isInside(range: Range, node: Node, offset: number): boolean {
  try {
    return range.isPointInRange(node, offset)
  } catch {
    return false
  }
}
