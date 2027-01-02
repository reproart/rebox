import path from 'node:path'
import { isNoteFile, type NoteLink } from '../shared/note-links'

/** What the graph knows of a note; `id` is its path in the folder */
export interface GraphNote {
  id: string
  title: string
  links: NoteLink[]
}

const { dirname, basename, join, normalize } = path.posix

/** How names are compared: macOS stores file names decomposed (й = и + a mark), people type them composed */
const keyOf = (name: string) =>
  name.normalize('NFC').toLocaleLowerCase().replace(/ё/g, 'е').split(/\s+/).filter(Boolean).join(' ')

const withoutExtension = (name: string) => (isNoteFile(name) ? name.slice(0, name.lastIndexOf('.')) : name)

/**
 * The links of a folder of notes, both ways. A name in `[[…]]` is a file name, a path, or the title of a note (its
 * first heading): files saved by the app have Latin names, while people write the title.
 */
export class NoteGraph {
  private readonly notes = new Map<string, GraphNote>()
  private readonly paths = new Map<string, string[]>()
  private readonly stems = new Map<string, string[]>()
  private readonly titles = new Map<string, string[]>()

  constructor(notes: Iterable<GraphNote>) {
    const add = (map: Map<string, string[]>, key: string, id: string) => {
      const ids = map.get(key)
      if (!ids) map.set(key, [id])
      else if (!ids.includes(id)) ids.push(id)
    }
    for (const note of notes) {
      const bare = withoutExtension(note.id)
      this.notes.set(note.id, note)
      add(this.paths, keyOf(note.id), note.id)
      add(this.paths, keyOf(bare), note.id)
      add(this.stems, keyOf(basename(bare)), note.id)
      if (note.title) add(this.titles, keyOf(note.title), note.id)
    }
  }

  /** The note that `name` means in the note `from`: of several, the nearest one */
  resolve(name: string, from: string): string | null {
    const here = dirname(from)
    const whole = name.trim().replace(/\\/g, '/')
    // a "#" may be a part of the name (C#) or begin a section: the whole name first
    for (const wanted of new Set([whole, whole.split('#')[0].trim()])) {
      if (!wanted) continue
      const bare = keyOf(withoutExtension(wanted))
      const found =
        this.paths.get(keyOf(normalize(join(here, wanted)))) ??
        this.paths.get(keyOf(wanted.replace(/^\/+/, ''))) ??
        this.stems.get(bare) ??
        (bare.includes('/') ? this.endingWith(`/${bare.replace(/^\/+/, '')}`) : undefined) ??
        this.titles.get(keyOf(wanted))
      if (found) return this.nearest(found, here)
    }
    return null
  }

  private endingWith(end: string): string[] | undefined {
    const ids = [...this.paths].filter(([key]) => key.endsWith(end)).flatMap(([, found]) => found)
    return ids.length ? ids : undefined
  }

  private nearest(ids: string[], here: string): string {
    const rank = (id: string) => [dirname(id) === here ? 0 : 1, id.split('/').length] as const
    return [...ids].sort((a, b) => {
      const [x, y] = [rank(a), rank(b)]
      return x[0] - y[0] || x[1] - y[1] || a.localeCompare(b)
    })[0]
  }

  private targetOf(link: NoteLink, from: string): string | null {
    if (link.kind === 'wiki') return this.resolve(link.target, from)
    return this.paths.get(keyOf(normalize(join(dirname(from), link.target))))?.[0] ?? null
  }

  /** The notes this one links to, each once, and the names its text has for them */
  linksFrom(id: string): { ids: string[]; names: { name: string; id: string }[] } {
    const ids = new Set<string>()
    const names = new Map<string, string>()
    for (const link of this.notes.get(id)?.links ?? []) {
      const target = this.targetOf(link, id)
      if (!target || target === id) continue
      ids.add(target)
      if (link.kind === 'wiki') names.set(link.target, target)
    }
    return { ids: [...ids], names: [...names].map(([name, target]) => ({ name, id: target })) }
  }

  /** The notes that link to this one, with the line of the link */
  linksTo(id: string): { id: string; text: string }[] {
    const found: { id: string; text: string }[] = []
    for (const note of this.notes.values()) {
      if (note.id === id) continue
      const here = note.links.filter((l) => this.targetOf(l, note.id) === id)
      // a line that says something about the link, when there is one
      if (here.length) found.push({ id: note.id, text: here.find((l) => l.context)?.context ?? '' })
    }
    return found
  }

  /** How a link to `to` is written in `from`: by its file name, with the folder where the name alone means another */
  linkText(to: string, from: string): string {
    const bare = withoutExtension(to)
    const name = [basename(bare), bare].find((n) => this.resolve(n, from) === to)
    // brackets in the name would end the link too early
    if (name && !/[[\]|]/.test(name)) return `[[${name}]]`
    const steps = path.posix.relative(dirname(from), to)
    return `[${basename(bare).replace(/[[\]]/g, '')}](<${steps.replace(/[<>%#]/g, encodeURIComponent)}>)`
  }
}
