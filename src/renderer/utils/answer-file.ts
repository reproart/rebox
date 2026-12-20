import { datedFileBase, latinFileBase } from '@shared/latin-name'

/**
 * A file name for an answer saved as Markdown: its first heading, or else its first line, cleaned of
 * Markdown and of what a file name may not hold, at most 60 characters, and ".md".
 */
const MAX_LENGTH = 60
// the names Windows keeps for devices
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

function firstLine(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const heading = lines.find((l) => /^\s{0,3}#{1,6}\s+\S/.test(l))
  const line = heading ?? lines.find((l) => l.replace(/[\s>*_`|\-=#~]/g, '') !== '') ?? ''
  return line
}

export function answerFileName(text: string): string {
  let name = firstLine(text)
    .replace(/^\s{0,3}#{1,6}\s+/, '') // heading marks
    .replace(/^[\s>*+-]+/, '') // quote and list marks
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // links and images: their text
    .replace(/[*_`~]/g, '') // emphasis and code marks
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ') // not allowed in a file name
    .replace(/\s+/g, ' ')
    .trim()
  if (name.length > MAX_LENGTH) {
    const cut = name.slice(0, MAX_LENGTH)
    // at a word, when there is one near the end
    const space = cut.lastIndexOf(' ')
    name = (space > MAX_LENGTH * 0.6 ? cut.slice(0, space) : cut).trim()
  }
  name = name.replace(/[. ]+$/, '') // Windows drops trailing dots and spaces
  if (!name) name = 'answer'
  if (RESERVED.test(name)) name = `_${name}`
  return `${name}.md`
}

/**
 * The name of an answer saved with no questions asked, without the extension: its title in Latin letters
 * ("plan-remonta"), or "answer-<date>-<time>" when the title has nothing to write in Latin.
 */
export function answerLatinBase(text: string, now = new Date()): string {
  const base = latinFileBase(answerFileName(text).replace(/\.md$/, ''))
  if (!base || RESERVED.test(base)) return datedFileBase('answer', now)
  return base
}

/** The text as a file's content: ends with one newline */
export function markdownFileContent(text: string): string {
  return `${text.replace(/\s+$/, '')}\n`
}

export type PictureData = { type: string; base64: string } | { error: string }

/**
 * A picture of an offline library (`rebox-zim://…`) means nothing outside the app, so a saved answer holds it as
 * data in the file. One that cannot be read becomes its caption in italics. Pictures from the web stay links:
 * they work wherever the file is opened, as long as the site keeps them.
 */
export async function embedLibraryPictures(text: string, read: (src: string) => Promise<PictureData>): Promise<string> {
  const pictures = [...text.matchAll(/!\[([^\]]*)\]\((rebox-zim:\/\/[^)\s]+)\)/g)]
  if (pictures.length === 0) return text
  const data = new Map<string, PictureData>()
  for (const src of new Set(pictures.map((m) => m[2]))) {
    data.set(src, await read(src).catch((err) => ({ error: String(err) })))
  }
  return text.replace(/!\[([^\]]*)\]\((rebox-zim:\/\/[^)\s]+)\)/g, (_all, alt: string, src: string) => {
    const picture = data.get(src)
    if (picture && 'base64' in picture) return `![${alt}](data:${picture.type};base64,${picture.base64})`
    return alt.trim() ? `*${alt.trim()}*` : ''
  })
}
