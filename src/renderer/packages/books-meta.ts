import { books } from './books'

export interface BookMetaInfo {
  title: string
  author: string
  cover: string
}

/** The details of the book files of a folder, asked for one after another (two at a time): a folder holds many books */
const cache = new Map<string, Promise<BookMetaInfo | null>>()
const waiting: (() => void)[] = []
let running = 0
const PARALLEL = 2

function next() {
  while (running < PARALLEL && waiting.length > 0) {
    running++
    waiting.shift()?.()
  }
}

/** The title, author and small cover of a book file; null when it cannot be read (a broken file is not asked again) */
export function loadBookMeta(path: string): Promise<BookMetaInfo | null> {
  const known = cache.get(path)
  if (known) return known
  const made = new Promise<BookMetaInfo | null>((resolve) => {
    waiting.push(() => {
      books
        .meta(path)
        .then(resolve, () => resolve(null))
        .finally(() => {
          running--
          next()
        })
    })
    next()
  })
  cache.set(path, made)
  return made
}

/** Forgets what was read (the folder was read again: a file may have changed) */
export function clearBookMeta() {
  cache.clear()
}
