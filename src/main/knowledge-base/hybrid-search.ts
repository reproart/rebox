import { stemmer as stemEn } from '@orama/stemmers/english'
import { stemmer as stemRu } from '@orama/stemmers/russian'

/**
 * Hybrid retrieval for knowledge bases (after go_proxy_min's internal/semantic/search.go):
 * vector ranking + BM25 word ranking, fused with RRF for ORDER, gated by absolute
 * signals for RELEVANCE.
 *
 * - RRF fuses ranks, so the top hit scores ~1 whatever you search for: it orders,
 *   it never says "this is relevant".
 * - Cosine gates: an unrelated query scores low however the index looks.
 * - Cosine alone loses exact matches (a short query against a long section, or a
 *   query in another language), so a chunk also passes when BM25 ranks it near the
 *   top AND it contains every informative query word — while a single shared rare
 *   word is not enough (that crowded answers out in the proxy).
 * - Hits are expanded back to their whole section when it fits the budget: a chunk
 *   is an indexing artefact, piece 3 of 5 answers half a question.
 */

export const RRF_K = 60
export const RRF_ALPHA = 0.5
/** Cosine gate for potion-multilingual (go_proxy_min's docs default) */
export const DEFAULT_COSINE_THRESHOLD = 0.35
/** How many results to return */
export const DEFAULT_TOP_K = 6
/** Candidates considered before gating, as a multiple of topK */
export const CANDIDATE_FACTOR = 4
/** A section is returned whole up to this many characters */
export const SECTION_BUDGET = 4000

const BM25_K1 = 1.2
const BM25_B = 0.75

// Words that carry no subject on their own (ru/en). Everything else of 3+ chars is informative.
const STOPWORDS = new Set(
  (
    'the and for are but not you all any can had her was one our out has his how its may new now see two way who did get ' +
    'let put say she too use what when where which while with this that from have they will would there their about into ' +
    'than then them these those been being does doing more most other some such only also just very should could ' +
    'как что это для или при так все его она они оно был была было были быть если чтобы когда где кто чем там тут ' +
    'уже ещё еще его её ее ним них нам вам вас нас мне меня тебя себя этот эта эти тот той тем того этом этой ' +
    'который которая которое которые также тоже лишь даже очень можно нужно надо есть нет без под над через после перед ' +
    // question words: "сколько дней отпуска" must not be blocked by "сколько" being absent from the documents
    'сколько какой какая какое какие каких каком какую почему зачем куда откуда делать why whom whose'
  ).split(' ')
)

function rawWords(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

/**
 * Snowball stem, so word forms match ("борща" → "борщ", "testing" → "test").
 * Cyrillic → Russian, Latin → English, anything else as is. Without it a query word
 * in another grammatical case counts as absent from the corpus and blocks the word gate.
 */
export function stemWord(word: string): string {
  if (/^\p{Script=Cyrillic}+$/u.test(word)) return stemRu(word)
  if (/^[a-z]+$/.test(word)) return stemEn(word)
  return word
}

export function tokenizeWords(text: string): string[] {
  return rawWords(text).map(stemWord)
}

export function isInformative(word: string): boolean {
  return (word.length >= 3 || /^\p{N}+$/u.test(word)) && !STOPWORDS.has(word)
}

export interface Bm25Index {
  docs: { tf: Map<string, number>; len: number }[]
  df: Map<string, number>
  avgLen: number
}

export function buildBm25(texts: string[]): Bm25Index {
  const df = new Map<string, number>()
  const docs = texts.map((text) => {
    const tf = new Map<string, number>()
    const words = tokenizeWords(text)
    for (const w of words) tf.set(w, (tf.get(w) ?? 0) + 1)
    for (const w of tf.keys()) df.set(w, (df.get(w) ?? 0) + 1)
    return { tf, len: words.length }
  })
  const avgLen = docs.reduce((n, d) => n + d.len, 0) / Math.max(1, docs.length)
  return { docs, df, avgLen }
}

/** Indices of matching docs, best first */
export function searchBm25(index: Bm25Index, query: string): { doc: number; score: number }[] {
  const terms = [...new Set(tokenizeWords(query))]
  const n = index.docs.length
  const scores: { doc: number; score: number }[] = []
  index.docs.forEach((d, doc) => {
    let score = 0
    for (const t of terms) {
      const f = d.tf.get(t)
      if (!f) continue
      const df = index.df.get(t) ?? 0
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5))
      score += (idf * f * (BM25_K1 + 1)) / (f + BM25_K1 * (1 - BM25_B + (BM25_B * d.len) / (index.avgLen || 1)))
    }
    if (score > 0) scores.push({ doc, score })
  })
  return scores.sort((a, b) => b.score - a.score)
}

/** The query's informative words: those the corpus knows, and those it has never seen. */
export function queryAnchor(index: Bm25Index, query: string): { terms: string[]; absent: string[] } {
  const informative = [...new Set(rawWords(query).filter(isInformative).map(stemWord))]
  return {
    terms: informative.filter((t) => index.df.has(t)),
    absent: informative.filter((t) => !index.df.has(t)),
  }
}

export function docHasAll(index: Bm25Index, doc: number, terms: string[]): boolean {
  return terms.every((t) => index.docs[doc].tf.has(t))
}

export interface Candidate {
  /** position in the corpus */
  doc: number
  /** RRF fusion, 0..1 — ordering only */
  score: number
  /** cosine to the query, or null when the vector search did not return this chunk */
  relevance: number | null
  /** 0-based BM25 rank, -1 when BM25 did not score it */
  lexicalRank: number
  /** contains every informative query word the corpus knows, and the corpus knows them all */
  covers: boolean
}

/**
 * Fuses the vector ranking (docs with cosine, best first) with BM25 over the corpus.
 * Returns candidates sorted by fused score.
 */
export function fuseRankings(
  index: Bm25Index,
  query: string,
  vectorHits: { doc: number; cosine: number }[]
): Candidate[] {
  const bm25 = searchBm25(index, query)
  const lexRank = new Map(bm25.map((s, rank) => [s.doc, rank]))
  const vecRank = new Map(vectorHits.map((h, rank) => [h.doc, rank]))
  const cosine = new Map(vectorHits.map((h) => [h.doc, h.cosine]))
  const anchor = queryAnchor(index, query)
  const anchored = anchor.terms.length > 0 && anchor.absent.length === 0

  const docs = new Set([...vecRank.keys(), ...lexRank.keys()])
  const out: Candidate[] = []
  for (const doc of docs) {
    let score = 0
    const v = vecRank.get(doc)
    const l = lexRank.get(doc)
    if (v !== undefined) score += RRF_ALPHA / (RRF_K + v)
    if (l !== undefined) score += (1 - RRF_ALPHA) / (RRF_K + l)
    out.push({
      doc,
      score: score * RRF_K, // 1.0 = rank 0 in both lists
      relevance: cosine.get(doc) ?? null,
      lexicalRank: l ?? -1,
      covers: anchored && docHasAll(index, doc, anchor.terms),
    })
  }
  return out.sort((a, b) => b.score - a.score)
}

/**
 * Keeps, in fused order, the first topK candidates that pass EITHER half:
 * meaning (cosine ≥ threshold) or words (BM25 rank < topK and covers the query).
 * With threshold null (a provider model whose cosine scale is unknown) every
 * candidate passes and only the ordering changes.
 */
export function gateHybrid(candidates: Candidate[], threshold: number | null, topK: number) {
  const kept: (Candidate & { by: 'meaning' | 'words' })[] = []
  let best = 0
  for (const c of candidates) {
    best = Math.max(best, c.relevance ?? 0)
    if (kept.length >= topK) continue
    const meaning = threshold === null || (c.relevance ?? 0) >= threshold
    const words = c.covers && c.lexicalRank >= 0 && c.lexicalRank < topK
    if (meaning || words) kept.push({ ...c, by: meaning ? 'meaning' : 'words' })
  }
  return { kept, best }
}

export interface CorpusChunk {
  fileId: number
  filename: string
  chunkIndex: number
  text: string
  /** heading path; undefined for chunks indexed before sections existed */
  section?: string
  sectionIndex?: number
}

export interface ExpandedResult {
  fileId: number
  filename: string
  section: string
  /** chunk indices the text was built from */
  chunkIndexes: number[]
  text: string
  /** whole section (true) or only the matching chunk (section too long / unknown) */
  wholeSection: boolean
  score: number
  relevance: number | null
  matchedBy: 'meaning' | 'words'
}

/** Groups hits by section and returns each section whole when it fits the budget. */
export function expandToSections(
  corpus: CorpusChunk[],
  hits: (Candidate & { by: 'meaning' | 'words' })[],
  budget = SECTION_BUDGET
): ExpandedResult[] {
  const results: ExpandedResult[] = []
  const seen = new Set<string>()
  for (const hit of hits) {
    const chunk = corpus[hit.doc]
    const key =
      chunk.sectionIndex === undefined
        ? `c:${chunk.fileId}:${chunk.chunkIndex}`
        : `s:${chunk.fileId}:${chunk.sectionIndex}`
    if (seen.has(key)) continue
    seen.add(key)
    const members =
      chunk.sectionIndex === undefined
        ? [chunk]
        : corpus
            .filter((c) => c.fileId === chunk.fileId && c.sectionIndex === chunk.sectionIndex)
            .sort((a, b) => a.chunkIndex - b.chunkIndex)
    const sectionText = members.map((c) => c.text).join('\n\n')
    const whole = members.length > 0 && sectionText.length <= budget
    results.push({
      fileId: chunk.fileId,
      filename: chunk.filename,
      section: chunk.section ?? '',
      chunkIndexes: whole ? members.map((c) => c.chunkIndex) : [chunk.chunkIndex],
      text: whole ? sectionText : chunk.text,
      wholeSection: whole && chunk.sectionIndex !== undefined,
      score: hit.score,
      relevance: hit.relevance,
      matchedBy: hit.by,
    })
  }
  return results
}

/** Document outline: sections in order with their chunk ranges and sizes. */
export function outlineOf(corpus: CorpusChunk[], fileId: number) {
  const sections = new Map<number, { section: string; chunks: number[]; chars: number }>()
  for (const c of corpus) {
    if (c.fileId !== fileId || c.sectionIndex === undefined) continue
    const s = sections.get(c.sectionIndex) ?? { section: c.section ?? '', chunks: [], chars: 0 }
    s.chunks.push(c.chunkIndex)
    s.chars += c.text.length
    sections.set(c.sectionIndex, s)
  }
  return [...sections.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, s]) => ({ section: s.section || '(intro)', chunks: s.chunks.sort((a, b) => a - b), chars: s.chars }))
}
