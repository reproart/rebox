import { chunkDocument } from '../knowledge-base/chunker'
import {
  buildBm25,
  type Bm25Index,
  CANDIDATE_FACTOR,
  type CorpusChunk,
  DEFAULT_COSINE_THRESHOLD,
  expandToSections,
  fuseRankings,
  gateHybrid,
} from '../knowledge-base/hybrid-search'
import { type Book, chapterText } from './epub'

/**
 * The search of one book for the model, by meaning and by words, as a knowledge base searches (the same chunker, the same
 * fusion of vector ranks and BM25, the same gates): the book's chapters are cut into parts of about 800 characters,
 * embedded with the local model when it is installed, and kept in memory for as long as the book is open. Without the
 * model the words decide.
 */

export type Encoder = (text: string) => Float32Array

interface BookIndex {
  chunks: CorpusChunk[]
  vecs: (Float32Array | null)[]
  bm25: Bm25Index
  withVectors: boolean
}

const indexes = new WeakMap<Book, BookIndex>()

const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

async function indexOf(book: Book, encoder: Encoder | null): Promise<BookIndex> {
  const known = indexes.get(book)
  // an index made without the model is made again once the model is there
  if (known && (known.withVectors || !encoder)) return known
  const chunks: CorpusChunk[] = []
  const vecs: (Float32Array | null)[] = []
  for (let chapter = 0; chapter < book.spine.length; chapter++) {
    const text = await chapterText(book, chapter)
    if (!text.trim()) continue
    const title = book.info.chapters[chapter]?.title || `${chapter + 1}`
    // the text has a line to a paragraph: blank lines between them let the chunker see the paragraphs
    const parts = chunkDocument(text.replace(/\n+/g, '\n\n'), title)
    parts.forEach((part, i) => {
      chunks.push({
        fileId: chapter,
        filename: title,
        chunkIndex: i,
        text: part.text,
        section: part.section,
        sectionIndex: part.sectionIndex,
      })
      vecs.push(encoder ? encoder(part.embedText) : null)
    })
    // a long book does not hold the main process: other work runs between chapters
    await new Promise((resolve) => setImmediate(resolve))
  }
  const bm25 = buildBm25(chunks.map((c) => `${c.filename}\n${c.text}`))
  const made: BookIndex = { chunks, vecs, bm25, withVectors: !!encoder }
  indexes.set(book, made)
  return made
}

export interface BookPassage {
  /** the chapter, counted from 0 */
  chapter: number
  chapterTitle: string
  text: string
  relevance: number | null
  matchedBy: 'meaning' | 'words'
}

/** The best parts of the book for a query, each from another place */
export async function searchPassages(
  book: Book,
  query: string,
  limit: number,
  encoder: Encoder | null
): Promise<{ passages: BookPassage[]; mode: 'meaning' | 'words' }> {
  const q = query.trim()
  if (!q) return { passages: [], mode: encoder ? 'meaning' : 'words' }
  const { chunks, vecs, bm25 } = await indexOf(book, encoder)
  let vectorHits: { doc: number; cosine: number }[] = []
  if (encoder) {
    const qv = encoder(q)
    const scored: { doc: number; cosine: number }[] = []
    for (let doc = 0; doc < vecs.length; doc++) {
      const v = vecs[doc]
      if (v) scored.push({ doc, cosine: dot(qv, v) })
    }
    vectorHits = scored.sort((a, b) => b.cosine - a.cosine).slice(0, limit * CANDIDATE_FACTOR * 2)
  }
  const candidates = fuseRankings(bm25, q, vectorHits).slice(0, limit * CANDIDATE_FACTOR)
  // without the model only the words decide (an infinite gate lets no cosine through)
  const { kept } = gateHybrid(candidates, encoder ? DEFAULT_COSINE_THRESHOLD : Number.POSITIVE_INFINITY, limit)
  const passages = expandToSections(chunks, kept).map(
    (r): BookPassage => ({
      chapter: r.fileId,
      chapterTitle: r.filename,
      text: r.text,
      relevance: r.relevance,
      matchedBy: r.matchedBy,
    })
  )
  return { passages, mode: encoder ? 'meaning' : 'words' }
}

/** A part of a chapter's text, from `offset`, at most `limit` characters, ending at a line break when it can */
export async function readChapter(book: Book, chapter: number, offset: number, limit: number) {
  const text = await chapterText(book, chapter)
  const from = Math.min(Math.max(0, offset), text.length)
  let to = Math.min(text.length, from + limit)
  if (to < text.length) {
    const lineEnd = text.lastIndexOf('\n', to)
    if (lineEnd > from + limit * 0.6) to = lineEnd
  }
  return {
    title: book.info.chapters[chapter]?.title ?? '',
    text: text.slice(from, to),
    offset: from,
    total: text.length,
    ...(to < text.length ? { nextOffset: to } : {}),
  }
}
