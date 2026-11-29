/**
 * Heading-aware chunker for knowledge base documents (port of the ideas in
 * go_proxy_min's library_chunker.go).
 *
 * What gets SEARCHED and what gets RETURNED are deliberately different sizes:
 * chunks stay small (~800 chars) so mean-pooled embeddings stay sharp, while a
 * reader wants the whole section around a hit — so every chunk records its
 * section, and search expands hits back into sections (see hybrid-search.ts).
 *
 * - Sections come from markdown ATX headings (#…######), ignoring "#" inside code fences.
 *   The section label is the heading path: "Install › On Linux".
 * - Blocks (paragraphs, lists, code fences) are packed up to CHUNK_TARGET chars.
 *   A block over CHUNK_MAX is split at sentence (or line) boundaries into BALANCED
 *   pieces — greedy max-sized pieces leave useless runts. Code fences stay whole
 *   up to SPLIT_ABOVE (a quarter over the cap), split beyond that.
 * - `text` is each chunk's own, non-overlapping content (joined back into a section);
 *   `embedText` adds the heading path and a short overlap from the previous chunk of
 *   the same section, for retrieval only.
 */

export const CHUNK_TARGET = 800
export const CHUNK_MAX = 1200
export const SPLIT_ABOVE = CHUNK_MAX + CHUNK_MAX / 4
export const OVERLAP = 150

export interface DocChunk {
  /** Own content, non-overlapping; sections are rebuilt by joining these */
  text: string
  /** What gets embedded: heading path + overlap + text */
  embedText: string
  /** Heading path, "" for text before the first heading */
  section: string
  /** Index of the section within the document (stable for a given text) */
  sectionIndex: number
}

interface Section {
  path: string
  body: string
}

const HEADING = /^(#{1,6})[ \t]+(.+?)[ \t#]*$/
const FENCE = /^\s*(```|~~~)/

export function splitSections(markdown: string): Section[] {
  const sections: Section[] = []
  const stack: { level: number; title: string }[] = []
  let current: string[] = []
  let currentPath = ''
  let inFence: string | null = null

  const flush = () => {
    const body = current.join('\n').trim()
    if (body || currentPath) sections.push({ path: currentPath, body })
    current = []
  }

  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const fence = line.match(FENCE)
    if (fence) {
      if (!inFence) inFence = fence[1]
      else if (fence[1] === inFence) inFence = null
      current.push(line)
      continue
    }
    const heading = !inFence && line.match(HEADING)
    if (heading) {
      flush()
      const level = heading[1].length
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop()
      stack.push({ level, title: heading[2].trim() })
      currentPath = stack.map((h) => h.title).join(' › ')
      continue
    }
    current.push(line)
  }
  flush()
  return sections.filter((s) => s.body.length > 0)
}

/** Paragraphs separated by blank lines; a code fence is one block even with blank lines inside. */
function splitBlocks(body: string): { text: string; code: boolean }[] {
  const blocks: { text: string; code: boolean }[] = []
  let buf: string[] = []
  let inFence: string | null = null
  const push = (code = false) => {
    const text = buf.join('\n').trim()
    if (text) blocks.push({ text, code })
    buf = []
  }
  for (const line of body.split('\n')) {
    const fence = line.match(FENCE)
    if (fence && !inFence) {
      push()
      inFence = fence[1]
      buf.push(line)
      continue
    }
    if (inFence) {
      buf.push(line)
      if (fence && fence[1] === inFence) {
        inFence = null
        push(true)
      }
      continue
    }
    if (line.trim() === '') push()
    else buf.push(line)
  }
  push(!!inFence)
  return blocks
}

/** Sentence-ish units; falls back to lines, then hard cuts for unbroken text. */
function splitUnits(text: string, code: boolean): string[] {
  const units = code ? text.split('\n') : text.split(/(?<=[.!?…。！？])\s+|\n+/u).filter((u) => u.trim().length > 0)
  const out: string[] = []
  for (const unit of units) {
    if (unit.length <= CHUNK_MAX) out.push(unit)
    else for (let i = 0; i < unit.length; i += CHUNK_TARGET) out.push(unit.slice(i, i + CHUNK_TARGET))
  }
  return out
}

/** Splits an oversized block into pieces of roughly equal size (no runts). */
function splitBalanced(text: string, code: boolean): string[] {
  const units = splitUnits(text, code)
  const sep = code ? '\n' : ' '
  const total = units.reduce((n, u) => n + u.length + 1, 0)
  const pieces = Math.max(1, Math.ceil(total / CHUNK_TARGET))
  const budget = Math.ceil(total / pieces)
  const out: string[] = []
  let cur = ''
  for (const unit of units) {
    if (cur && cur.length + unit.length + 1 > budget && out.length < pieces - 1) {
      out.push(cur)
      cur = unit
    } else {
      cur = cur ? cur + sep + unit : unit
    }
  }
  if (cur) out.push(cur)
  return out
}

function overlapTail(text: string): string {
  if (text.length <= OVERLAP) return text
  const tail = text.slice(-OVERLAP)
  const space = tail.search(/\s/)
  return (space >= 0 ? tail.slice(space + 1) : tail).trim()
}

export function chunkDocument(markdown: string, filename = ''): DocChunk[] {
  const chunks: DocChunk[] = []
  splitSections(markdown).forEach((section, sectionIndex) => {
    // pack blocks into chunks
    const texts: string[] = []
    let cur = ''
    for (const block of splitBlocks(section.body)) {
      const oversized = block.code ? block.text.length > SPLIT_ABOVE : block.text.length > CHUNK_MAX
      const parts = oversized ? splitBalanced(block.text, block.code) : [block.text]
      for (const part of parts) {
        if (cur && cur.length + part.length + 2 > CHUNK_TARGET) {
          texts.push(cur)
          cur = part
        } else {
          cur = cur ? `${cur}\n\n${part}` : part
        }
      }
    }
    if (cur) texts.push(cur)

    const label = [filename, section.path].filter(Boolean).join(' › ')
    texts.forEach((text, i) => {
      const overlap = i > 0 ? `${overlapTail(texts[i - 1])}\n` : ''
      chunks.push({
        text,
        embedText: `${label ? `${label}\n` : ''}${overlap}${text}`,
        section: section.path,
        sectionIndex,
      })
    })
  })
  return chunks
}
