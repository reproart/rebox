import { open, stat } from 'node:fs/promises'
import {
  buildBm25,
  type Bm25Index,
  CANDIDATE_FACTOR,
  type CorpusChunk,
  DEFAULT_COSINE_THRESHOLD,
  expandToSections,
  fuseRankings,
  gateHybrid,
} from './knowledge-base/hybrid-search'
import { chunkDocument } from './knowledge-base/chunker'
import { splitAnnotations } from './note-annotations'
import type { NotesFolder } from './notes-folder'

/** A note larger than this is indexed by its first part only */
const INDEX_READ_BYTES = 512 * 1024
/** The index lets other work run after this many files */
const YIELD_EVERY = 25

export type Encoder = (text: string) => Float32Array

export interface NoteHit {
  id: string
  name: string
  folder: string
  mtimeMs: number
  /** the heading path of the part that matched */
  section: string
  /** that part of the note (the whole section when it is short) */
  text: string
  /** cosine to the query, when the meaning was compared */
  relevance: number | null
  matchedBy: 'meaning' | 'words'
}

interface Chunk {
  text: string
  section: string
  sectionIndex: number
  chunkIndex: number
  vec: Float32Array | null
}
interface IndexedFile {
  id: string
  name: string
  folder: string
  mtimeMs: number
  size: number
  tags: string[]
  chunks: Chunk[]
}

const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

/**
 * Search of the notes folder by meaning and by words, the way a knowledge base searches (the same chunker, the same
 * fusion of vector ranks and BM25, the same gates): chunks with their vectors are kept in memory for as long as the
 * app runs and a file is read and embedded again only when its time or size changed. The model is static (a table
 * lookup), so a library of thousands of notes is indexed in seconds and nothing is saved to disk. Without the
 * embedding model it still searches by words.
 */
export class NotesSearchIndex {
  private readonly files = new Map<string, IndexedFile>()
  private corpusKey = ''
  private corpus: {
    chunks: CorpusChunk[]
    vecs: (Float32Array | null)[]
    owners: IndexedFile[]
    bm25: Bm25Index
  } | null = null
  private building: Promise<void> | null = null

  constructor(
    private readonly folder: NotesFolder,
    /** the embedding model, or null when it is not installed */
    private readonly getEncoder: () => Promise<Encoder | null>,
    private readonly tagsOf: (text: string) => string[] = () => []
  ) {}

  private async refresh(encoder: Encoder | null): Promise<void> {
    const { files } = await this.folder.scanFiles()
    const alive = new Set<string>()
    let n = 0
    for (const file of files) {
      alive.add(file.abs)
      if (++n % YIELD_EVERY === 0) await new Promise((resolve) => setImmediate(resolve))
      let st: import('node:fs').Stats
      try {
        st = await stat(file.abs)
      } catch {
        continue
      }
      const known = this.files.get(file.abs)
      const needVectors = encoder !== null && known !== undefined && known.chunks.some((c) => c.vec === null)
      if (known && known.mtimeMs === st.mtimeMs && known.size === st.size && !needVectors) continue
      let text: string
      try {
        // the authorship block at the end (iA Writer, Hermes) says who wrote what: not something to find
        text = splitAnnotations(await readText(file.abs)).text
      } catch {
        continue
      }
      const slash = file.id.lastIndexOf('/')
      const base = file.id.slice(slash + 1)
      const name = base.slice(0, base.lastIndexOf('.') > 0 ? base.lastIndexOf('.') : base.length)
      const chunks = chunkDocument(text, name).map((c, i) => ({
        text: c.text,
        section: c.section,
        sectionIndex: c.sectionIndex,
        chunkIndex: i,
        vec: encoder ? encoder(c.embedText) : null,
      }))
      this.files.set(file.abs, {
        id: file.id,
        name,
        folder: slash < 0 ? '' : file.id.slice(0, slash),
        mtimeMs: st.mtimeMs,
        size: st.size,
        tags: this.tagsOf(text),
        chunks,
      })
    }
    for (const key of [...this.files.keys()]) if (!alive.has(key)) this.files.delete(key)
  }

  /** Reads what changed since the last search; one run at a time */
  private async ensure(encoder: Encoder | null): Promise<void> {
    while (this.building) await this.building.catch(() => undefined)
    this.building = this.refresh(encoder).finally(() => {
      this.building = null
    })
    await this.building
  }

  private corpusOf(): NonNullable<NotesSearchIndex['corpus']> {
    const files = [...this.files.values()].sort((a, b) => a.id.localeCompare(b.id))
    const key = files.map((f) => `${f.id}:${f.mtimeMs}:${f.size}:${f.chunks[0]?.vec ? 'v' : 'w'}`).join('|')
    if (this.corpus && key === this.corpusKey) return this.corpus
    const chunks: CorpusChunk[] = []
    const vecs: (Float32Array | null)[] = []
    const owners: IndexedFile[] = []
    files.forEach((f, fileId) => {
      owners.push(f)
      for (const c of f.chunks) {
        chunks.push({
          fileId,
          filename: f.name,
          chunkIndex: c.chunkIndex,
          text: c.text,
          section: c.section,
          sectionIndex: c.sectionIndex,
        })
        vecs.push(c.vec)
      }
    })
    // the words of a heading path count too, and so does the name of the note
    const bm25 = buildBm25(chunks.map((c) => `${c.filename}\n${c.section ?? ''}\n${c.text}`))
    this.corpus = { chunks, vecs, owners, bm25 }
    this.corpusKey = key
    return this.corpus
  }

  /**
   * The best parts of the notes for a query, each from another place; `tags` must all be on the note, `only` (ids)
   * limits the notes searched; a hit is expanded to its section when that fits `budget` characters
   */
  async search(
    query: string,
    options: { limit?: number; tags?: string[]; only?: Set<string>; budget?: number } = {}
  ): Promise<{ hits: NoteHit[]; mode: 'meaning' | 'words' }> {
    const limit = options.limit ?? 8
    const q = query.trim()
    if (!q) return { hits: [], mode: 'words' }
    const encoder = await this.getEncoder()
    await this.ensure(encoder)
    const { chunks, vecs, owners, bm25 } = this.corpusOf()
    const want = (options.tags ?? []).map((t) => t.toLowerCase())
    const eligible = (doc: number) =>
      want.every((t) => owners[chunks[doc].fileId].tags.includes(t)) &&
      (!options.only || options.only.has(owners[chunks[doc].fileId].id))

    let vectorHits: { doc: number; cosine: number }[] = []
    if (encoder) {
      const qv = encoder(q)
      const scored: { doc: number; cosine: number }[] = []
      for (let doc = 0; doc < vecs.length; doc++) {
        const v = vecs[doc]
        if (v) scored.push({ doc, cosine: dot(qv, v) })
      }
      // with a filter every chunk is a candidate: the best ones may all be in notes that are left out
      const keep = options.only || want.length ? scored.length : limit * CANDIDATE_FACTOR * 2
      vectorHits = scored.sort((a, b) => b.cosine - a.cosine).slice(0, keep)
    }
    const candidates = fuseRankings(bm25, q, vectorHits)
      .filter((c) => eligible(c.doc))
      .slice(0, limit * CANDIDATE_FACTOR)
    // without the model only the words decide (an infinite gate lets no cosine through)
    const { kept } = gateHybrid(candidates, encoder ? DEFAULT_COSINE_THRESHOLD : Number.POSITIVE_INFINITY, limit)
    const hits = expandToSections(chunks, kept, options.budget).map((r): NoteHit => {
      const owner = owners[r.fileId]
      return {
        id: owner.id,
        name: owner.name,
        folder: owner.folder,
        mtimeMs: owner.mtimeMs,
        section: r.section,
        text: r.text,
        relevance: r.relevance,
        matchedBy: r.matchedBy,
      }
    })
    return { hits, mode: encoder ? 'meaning' : 'words' }
  }
}

async function readText(file: string): Promise<string> {
  const handle = await open(file, 'r')
  try {
    const buf = new Uint8Array(INDEX_READ_BYTES)
    const { bytesRead } = await handle.read(buf, 0, INDEX_READ_BYTES, 0)
    return new TextDecoder().decode(buf.subarray(0, bytesRead)).replace(/\r\n?/g, '\n')
  } finally {
    await handle.close()
  }
}
