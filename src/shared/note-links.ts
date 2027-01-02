/**
 * Links between the notes of the folder, as text: `[[name]]`, the way Obsidian, iA Writer and Hermes write them, and
 * Markdown links to note files. They are read from the text itself, so they stay right whoever edits the files. Which
 * note a name means is decided in main/note-graph.ts.
 */
import { NOTES_FOLDER_EXTENSIONS } from './notes-folder'

const WIKI = /(!?)\[\[([^[\]|\n]+)(?:\|([^[\]\n]*))?\]\]/g
const MARKDOWN = /(?<!!)\[[^\]\n]*\]\((?:<([^>\n]+)>|([^)\s]+))[^)\n]*\)/g
const SCHEME = /^[a-z][a-z0-9+.-]*:/i
const FENCE = /^\s*(```|~~~)/
const INLINE_CODE = /`[^`\n]*`/g
const HEADING = /^#{1,6}\s+(\S.*?)[\s#]*$/
const CONTEXT_CHARS = 160

/**
 * The block iA Writer and Hermes keep at the end of a file to say who wrote what (see main/note-annotations.ts). It
 * is only read at the very end, and counts the characters above it.
 */
export const ANNOTATION_BLOCK =
  /(?:^|(?<=\n))---[ \t]*\r?\n(?<head>[^\r\n]*?):[ \t]*(?<covers>\d+(?:,\d+)?)[ \t]+SHA-256[ \t]+(?<hash>[0-9a-fA-F]{20,64})[ \t]*\r?\n(?<lines>(?:(?!\.\.\.)[^\r\n]*\r?\n)*)\.\.\.\s*$/

export interface NoteLink {
  target: string
  /** `[[name]]`, or a Markdown link with the path of a file */
  kind: 'wiki' | 'path'
  /** the line it stands in; empty when the line has nothing but links */
  context: string
}

export const isNoteFile = (name: string) => NOTES_FOLDER_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext))

/** The lines outside code fences, those in a fence as null */
function* openLines(text: string): Generator<[string, boolean]> {
  let fence: string | null = null
  for (const line of text.split('\n')) {
    const marker = FENCE.exec(line)?.[1]
    const inside = fence !== null || !!marker
    if (marker) fence = fence === null ? marker : fence === marker ? null : fence
    yield [line, inside]
  }
}

function contextOf(line: string, start: number, end: number): string {
  const text = line.trim()
  if (!/[\p{L}\p{N}]/u.test(text.replace(WIKI, ' ').replace(MARKDOWN, ' '))) return ''
  if (text.length <= CONTEXT_CHARS) return text
  const pad = Math.max(0, Math.floor((CONTEXT_CHARS - (end - start)) / 2))
  const left = Math.max(0, start - pad)
  const right = Math.min(line.length, end + pad)
  return `${left ? '…' : ''}${line.slice(left, right).trim()}${right < line.length ? '…' : ''}`
}

const decoded = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** The title of a note (its first heading, or else its first line) and its links; what stands in code is neither */
export function parseNoteLinks(text: string): { title: string; links: NoteLink[] } {
  const links: NoteLink[] = []
  let heading = ''
  let first = ''
  for (const [raw, code] of openLines(text)) {
    if (code || !raw.trim()) continue
    heading ||= HEADING.exec(raw.trim())?.[1] ?? ''
    first ||= raw.trim()
    if (!raw.includes('[')) continue
    // blanked, not taken out: the places stay those of the line
    const line = raw.replace(INLINE_CODE, (m) => ' '.repeat(m.length))
    for (const m of line.matchAll(WIKI)) {
      const target = m[2].trim()
      // [[#part]] stays inside the note
      if (target && !target.startsWith('#'))
        links.push({ target, kind: 'wiki', context: contextOf(raw, m.index, m.index + m[0].length) })
    }
    for (const m of line.matchAll(MARKDOWN)) {
      const whole = decoded(m[1] ?? m[2])
      const target = isNoteFile(whole) ? whole : whole.split('#')[0]
      if (target && !SCHEME.test(target) && isNoteFile(target))
        links.push({ target, kind: 'path', context: contextOf(raw, m.index, m.index + m[0].length) })
    }
  }
  return {
    title: (heading || first)
      .replace(/[*_`~]|^>\s*|^[-+]\s+/g, '')
      .trim()
      .slice(0, 120),
    links,
  }
}

/** An edit of the text above the block of authors, which stays at the end and right about what it counted */
export function editAboveAnnotations(raw: string, edit: (text: string) => string): string {
  const m = ANNOTATION_BLOCK.exec(raw)
  if (!m) return edit(raw)
  const text = raw.slice(0, m.index).trimEnd()
  const edited = edit(text).trimEnd()
  // what is added goes on a line of its own: a character put inside the counted ones would make the block wrong
  const added = edited.startsWith(text) ? edited.slice(text.length).trim() : null
  const above = added === null ? edited : added ? `${text}\n\n${added}` : text
  return `${above}\n\n${raw.slice(m.index)}`
}

/** The text with a link to a note at its end; links added one after another share a line */
export function appendNoteLink(raw: string, link: string): string {
  return editAboveAnnotations(raw, (text) => {
    const body = text.trimEnd()
    const last = body.slice(body.lastIndexOf('\n') + 1)
    const joint = !body ? '' : /^(\[\[[^[\]\n]+\]\]\s*)+$/.test(last) ? ' ' : '\n\n'
    return `${body}${joint}${link}\n`
  })
}

const NOTE_HREF = '#note-'

/** The text with every `[[name]]` of `names` as a Markdown link that `linkedNoteAt` knows; the lines stay the same */
export function linkNoteNames(text: string, names: string[]): string {
  if (!names.length || !text.includes('[[')) return text
  const out: string[] = []
  for (const [line, code] of openLines(text)) {
    out.push(
      code
        ? line
        : line.replace(/`[^`\n]*`|(!?)\[\[([^[\]|\n]+)(?:\|([^[\]\n]*))?\]\]/g, (whole, _embed, name, label) => {
            const n = name === undefined ? -1 : names.indexOf(String(name).trim())
            if (n < 0) return whole
            const shown = String(label ?? '').trim() || String(name).trim()
            return `[${shown.replace(/([\\`*_[\]<>~$#])/g, '\\$1')}](${NOTE_HREF}${n})`
          })
    )
  }
  return out.join('\n')
}

/** The place in `names` of the note a link of `linkNoteNames` leads to; -1 for any other link */
export function linkedNoteAt(href: string): number {
  return href.startsWith(NOTE_HREF) ? Number(href.slice(NOTE_HREF.length)) : -1
}
