import os from 'node:os'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { vi } from 'vitest'
import { bm25Of, buildCorpus, cases, evaluate, searchCorpus } from './golden-helpers'
import { CANDIDATE_FACTOR, DEFAULT_COSINE_THRESHOLD, DEFAULT_TOP_K } from './hybrid-search'

/**
 * The golden set (eval/rag-golden) with the built-in embedding model: the meaning half joins the
 * words half, with the same fusion and gate as a real search. Needs the model (about 250 MB):
 *   - installed in the app (Settings → Knowledge Base), or the folder in RAG_GOLDEN_MODEL_HOME
 *     (a folder that holds models/<id>/), or
 *   - RAG_GOLDEN_DOWNLOAD=1 downloads it (checked against its sha256) into RAG_GOLDEN_MODEL_HOME,
 *     default a folder in the temp directory (the CI job caches it).
 * Without the model the tests are skipped, with a line saying so.
 */

const home = vi.hoisted(
  () => process.env.RAG_GOLDEN_MODEL_HOME ?? `${process.env.TMPDIR ?? '/tmp'}/rebox-rag-golden-home`
)
vi.mock('electron', () => ({ app: { getPath: () => home } }))
vi.mock('../store-node', () => ({ getSettings: () => ({}) }))

const embeddings = await import('../local-embeddings')

let ready = false
beforeAll(
  async () => {
    ready = await embeddings.isLocalEmbeddingInstalled()
    if (!ready && process.env.RAG_GOLDEN_DOWNLOAD === '1') {
      await embeddings.downloadModel()
      ready = await embeddings.isLocalEmbeddingInstalled()
      if (!ready) throw new Error('The embedding model could not be downloaded')
    }
    if (!ready)
      console.warn(`golden set with embeddings skipped: no model in ${home} (RAG_GOLDEN_DOWNLOAD=1 fetches it)`)
  },
  15 * 60 * 1000
)

describe('golden set: words and meaning', () => {
  it('finds the section for every question, also those put in other words', async (ctx) => {
    if (!ready) return ctx.skip()
    const model = await embeddings.getLocalModel()
    const corpus = buildCorpus()
    const bm25 = bm25Of(corpus)
    // embedText is not in the corpus rows; the heading path and the text are what the model reads
    const vectors = corpus.map((c) => model.encode(`${c.section ?? ''}\n${c.text}`))
    const { cosine } = await import('../local-embeddings/model2vec')
    const run = (q: string) => {
      const qv = model.encode(q)
      const hits = vectors
        .map((v, doc) => ({ doc, cosine: cosine(qv, v) }))
        .sort((a, b) => b.cosine - a.cosine)
        .slice(0, DEFAULT_TOP_K * CANDIDATE_FACTOR * 2)
      return searchCorpus(corpus, bm25, q, hits, DEFAULT_COSINE_THRESHOLD)
    }
    const rows = await evaluate(
      run,
      cases.filter((c) => !c.none)
    )
    const table = rows.map((r) => `${r.rank < 0 ? 'MISS' : `#${r.rank + 1}  `}  ${r.case.q}`).join('\n')
    if (process.env.RAG_GOLDEN_VERBOSE) process.stderr.write(`\n${table}\n`)

    // the words half still works with the meaning half on
    const words = rows.filter((r) => r.case.needs === 'words')
    expect(words.filter((r) => r.rank < 0 || r.rank > 2).map((r) => r.case.q)).toEqual([])
    // questions in other words: most of them found in the top three
    const meaning = rows.filter((r) => r.case.needs === 'meaning')
    const found = meaning.filter((r) => r.rank >= 0 && r.rank <= 2).length
    expect(found / meaning.length, `found ${found} of ${meaning.length}\n${table}`).toBeGreaterThanOrEqual(0.8)

    // a question the documents do not cover: the cosine gate keeps the nonsense out
    const unrelated = await evaluate(
      run,
      cases.filter((c) => c.none)
    )
    expect(unrelated.filter((r) => r.results.length > 0).map((r) => r.case.q)).toEqual([])
  }, 120_000)
})
