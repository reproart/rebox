import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { chunkDocument } from './chunker'
import {
  buildBm25,
  CANDIDATE_FACTOR,
  type CorpusChunk,
  DEFAULT_TOP_K,
  type ExpandedResult,
  expandToSections,
  fuseRankings,
  gateHybrid,
} from './hybrid-search'

/**
 * The golden set for search (eval/rag-golden): Russian and English documents, and questions with the
 * section that has to be found. The documents go through the real chunker and the real ranking
 * (BM25 with stems, fusion, the gate, whole sections), as in a knowledge base; no model is called
 * here. The tests are golden.test.ts (words only) and golden-embeddings.test.ts (with the built-in
 * embedding model, when it is installed).
 */

const root = path.resolve(__dirname, '../../../eval/rag-golden')

export interface GoldenCase {
  q: string
  file?: string
  section?: string
  needs?: 'words' | 'meaning'
  none?: boolean
}
export const cases: GoldenCase[] = JSON.parse(readFileSync(path.join(root, 'cases.json'), 'utf8'))

export function buildCorpus(): CorpusChunk[] {
  const corpus: CorpusChunk[] = []
  const files = readdirSync(path.join(root, 'docs')).sort()
  files.forEach((filename, fileId) => {
    const chunks = chunkDocument(readFileSync(path.join(root, 'docs', filename), 'utf8'), filename)
    chunks.forEach((c, chunkIndex) =>
      corpus.push({ fileId, filename, chunkIndex, text: c.text, section: c.section, sectionIndex: c.sectionIndex })
    )
  })
  return corpus
}

/** What a knowledge base returns for the query; vectorHits are the cosine hits of the embedding half (none: words only) */
export function searchCorpus(
  corpus: CorpusChunk[],
  bm25: ReturnType<typeof buildBm25>,
  query: string,
  vectorHits: { doc: number; cosine: number }[] = [],
  threshold: number | null = 2 // above any cosine: only the words half can let a chunk in
) {
  const candidates = fuseRankings(bm25, query, vectorHits).slice(0, DEFAULT_TOP_K * CANDIDATE_FACTOR)
  const { kept } = gateHybrid(candidates, threshold, DEFAULT_TOP_K)
  return expandToSections(corpus, kept)
}

/** BM25 sees the heading path too, as in file-loaders.ts */
export const bm25Of = (corpus: CorpusChunk[]) => buildBm25(corpus.map((c) => `${c.section ?? ''}\n${c.text}`))

export type Row = { case: GoldenCase; results: ExpandedResult[]; rank: number }

export function evaluate(
  run: (q: string) => ReturnType<typeof expandToSections> | Promise<ReturnType<typeof expandToSections>>,
  selected: GoldenCase[]
) {
  return Promise.all(
    selected.map(async (c) => {
      const results = await run(c.q)
      const rank = c.none
        ? -1
        : results.findIndex(
            (r) => r.filename === c.file && (r.section === c.section || r.section.endsWith(c.section ?? ''))
          )
      return { case: c, results, rank }
    })
  )
}
