/**
 * What the model sees of a reader's highlights (see toolsets/book.ts and notes.ts): each highlight with the text around
 * it, so that it is read as a part of the whole and not as a cut-out line. A highlight is kept as its words and a little
 * of the text before and after (see components/books/anchors.ts); here it is found again in the plain text of a chapter
 * or a note, and highlights that lie near one another are joined into one passage.
 */

export interface HighlightAnchor {
  text: string
  prefix: string
  suffix: string
  /** the reader's own note on it */
  note?: string
}

export interface FoundHighlight extends HighlightAnchor {
  /** where it is in the text: start and end */
  start: number
  end: number
}

/** A text without its white space, and where each kept letter was: the highlight is found though the spacing differs */
function squash(text: string): { flat: string; at: number[] } {
  let flat = ''
  const at: number[] = []
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i])) continue
    flat += text[i]
    at.push(i)
  }
  return { flat, at }
}

/** The plain text of Markdown, to look a highlight up in it: no marks of formatting, links as their words */
export function markdownToPlain(markdown: string): string {
  return markdown
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*>+[ \t]?/gm, '')
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gm, '')
    .replace(/[*_`~|]/g, '')
}

/** Where a highlight is in `text`, or null when its words are not there; the surroundings tell equal words apart */
export function locateHighlight(text: string, anchor: HighlightAnchor): FoundHighlight | null {
  const body = squash(text)
  const want = squash(anchor.text).flat
  if (!want) return null
  const before = squash(anchor.prefix).flat
  const after = squash(anchor.suffix).flat
  let start = body.flat.indexOf(before + want + after)
  if (start !== -1) start += before.length
  else {
    // the surroundings do not match (the text reads a little differently here): the words that match best
    let best = -1
    let bestScore = -1
    for (let i = body.flat.indexOf(want); i !== -1; i = body.flat.indexOf(want, i + 1)) {
      let score = 0
      for (let k = 1; k <= before.length && body.flat[i - k] === before[before.length - k]; k++) score++
      for (let k = 0; k < after.length && body.flat[i + want.length + k] === after[k]; k++) score++
      if (score > bestScore) {
        best = i
        bestScore = score
      }
    }
    start = best
  }
  if (start === -1) return null
  return {
    ...anchor,
    start: body.at[start],
    end: body.at[start + want.length - 1] + 1,
  }
}

export interface HighlightPassage {
  /** the text with its highlighted words between [[ and ]] */
  text: string
  /** the highlights in it that carry a note of the reader's */
  notes: { text: string; note: string }[]
  /** how many highlights the passage holds */
  count: number
}

/**
 * The highlights of one text as passages: each with `context` characters of the text before it and after it, and those
 * that are near one another joined in one passage, with the highlighted words marked. A highlight whose words are no
 * longer in the text is counted in `lost`.
 */
export function buildPassages(
  text: string,
  anchors: HighlightAnchor[],
  context: number
): { passages: HighlightPassage[]; lost: number } {
  const found: FoundHighlight[] = []
  let lost = 0
  for (const anchor of anchors) {
    const place = locateHighlight(text, anchor)
    if (place) found.push(place)
    else lost++
  }
  found.sort((a, b) => a.start - b.start)
  const groups: FoundHighlight[][] = []
  for (const h of found) {
    const last = groups[groups.length - 1]
    // joined when the context of the one reaches the context of the next
    if (last && h.start - last[last.length - 1].end <= context * 2) last.push(h)
    else groups.push([h])
  }
  const passages = groups.map((group) => {
    const from = Math.max(0, group[0].start - context)
    const to = Math.min(text.length, group[group.length - 1].end + context)
    let out = from > 0 ? '…' : ''
    let cursor = from
    for (const h of group) {
      out += `${text.slice(cursor, h.start)}[[${text.slice(h.start, h.end)}]]`
      cursor = h.end
    }
    out += text.slice(cursor, to) + (to < text.length ? '…' : '')
    return {
      text: out
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim(),
      notes: group
        .filter((h) => h.note?.trim())
        .map((h) => ({ text: text.slice(h.start, h.end).replace(/\s+/g, ' ').trim(), note: h.note as string })),
      count: group.length,
    }
  })
  return { passages, lost }
}

/** The key under which the highlights of a document of the notes folder are kept: the folder and the file's path in it */
export function documentMarksKey(folder: string, id: string): string {
  return `doc:${folder.replace(/[\\/]+$/, '')}/${id}`
}
