import { createHash } from 'node:crypto'

/**
 * Markdown Annotations (https://github.com/iainc/Markdown-Annotations): who wrote which characters of a note, kept in
 * a block at the end of the file. iA Writer writes it, and so does Hermes for its own text:
 *
 *     ---
 *     Annotations: 0,95 SHA-256 1132bf5e376a605f5beed4b204456114
 *     @Anna: 0,20 33,4
 *     &Hermes: 20,13 37,8
 *     ...
 *
 * Ranges count characters as people see them (grapheme clusters). `@` is a person, `&` an AI, `*` quoted material;
 * text in no range is the user's. The hash says whether the text still is the one the block describes; when it is
 * not (a program that does not know the block changed it), the ranges mean nothing and the note counts as the user's.
 */

const BLOCK =
  /(?:^|(?<=\n))---[ \t]*\r?\n(?<head>[^\r\n]*?):[ \t]*(?<covers>\d+(?:,\d+)?)[ \t]+SHA-256[ \t]+(?<hash>[0-9a-fA-F]{20,64})[ \t]*\r?\n(?<lines>(?:(?!\.\.\.)[^\r\n]*\r?\n)*)\.\.\.\s*$/
const AUTHOR = /^(?<key>[@&*](?:\\.|[^:\\])*):(?<ranges>[ \t\d,]*)$/

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const graphemes = (text: string) => Array.from(segmenter.segment(text), (s) => s.segment)

const range = (part: string): [number, number] => {
  const [start, count] = part.split(',')
  return [Number.parseInt(start, 10), count === undefined ? 1 : Number.parseInt(count, 10)]
}

export interface AnnotatedNote {
  /** the text without the block */
  text: string
  /** one entry per character: the author's key ('&Hermes', '@Anna'), null for the user; null when the block is wrong */
  authors: (string | null)[] | null
}

export function splitAnnotations(raw: string): AnnotatedNote {
  const m = BLOCK.exec(raw)
  if (!m || m.index === undefined || !m.groups) return { text: raw, authors: graphemes(raw).map(() => null) }
  const before = raw.slice(0, m.index)
  const chars = graphemes(before)
  const [at, length] = range(m.groups.covers)
  // the empty line before the block belongs to the block
  const text = before.replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, '$1')
  const covered = chars.slice(at, at + length).join('')
  const digest = createHash('sha256').update(covered, 'utf8').digest('hex')
  if (at + length > chars.length || !digest.startsWith(m.groups.hash.toLowerCase())) return { text, authors: null }
  const authors: (string | null)[] = chars.map(() => null)
  for (const line of m.groups.lines.split(/\r?\n/)) {
    const a = AUTHOR.exec(line.trim())
    if (!a?.groups) continue
    for (const part of a.groups.ranges.trim().split(/\s+/)) {
      if (!part) continue
      const [start, count] = range(part)
      for (let i = start; i < Math.min(start + count, authors.length); i++) authors[i] = a.groups.key.trim()
    }
  }
  return { text, authors: authors.slice(0, graphemes(text).length) }
}

/** A key's name: '&Hermes' -> 'Hermes' */
export const authorName = (key: string) => key.slice(1).replace(/\\(.)/g, '$1').trim()

/**
 * Who wrote a piece of the note: "the user" for the user's own lines, the names of the others, in the order met. The
 * piece is matched line by line (a search returns whole lines of the note).
 */
export function writersOf(note: AnnotatedNote, piece: string): string[] {
  const others: [string, string[]][] = []
  if (note.authors?.some((a) => a !== null)) {
    let at = 0
    for (const line of note.text.split(/(?<=\n)/)) {
      const chars = graphemes(line)
      const who = new Set<string>()
      chars.forEach((ch, i) => {
        const key = note.authors?.[at + i]
        if (key && !/\s/.test(ch)) who.add(authorName(key))
      })
      if (who.size) others.push([line.replace(/\s+/g, ' ').trim(), [...who]])
      at += chars.length
    }
  }
  const found: string[] = []
  let mine = false
  for (const raw of piece.split('\n')) {
    const w = raw.replace(/\s+/g, ' ').trim()
    if (!w) continue
    const names = others.find(([line]) => line && (line.includes(w) || w.includes(line)))?.[1]
    if (names) found.push(...names)
    else mine = true
  }
  const out = [...(mine ? ['the user'] : []), ...found]
  return out.length ? [...new Set(out)] : ['the user']
}
