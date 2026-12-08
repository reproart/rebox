import { describe, expect, it } from 'vitest'
import { bm25Of, buildCorpus, cases, evaluate, searchCorpus } from './golden-helpers'

/**
 * Search over the golden set (eval/rag-golden), words half only: always runs, no model. A change
 * of the chunker, the stemmer or the ranking that loses a section fails here.
 */

describe('golden set: the corpus', () => {
  const corpus = buildCorpus()
  it('has the documents of both languages, cut into sections the cases name', () => {
    const sections = new Set(corpus.map((c) => `${c.filename}|${c.section}`))
    for (const c of cases.filter((x) => !x.none)) {
      expect(
        [...sections].some((s) => s.startsWith(`${c.file}|`) && s.endsWith(c.section ?? '')),
        `${c.file} › ${c.section}`
      ).toBe(true)
    }
  })
})

describe('golden set: words only', () => {
  const corpus = buildCorpus()
  const bm25 = bm25Of(corpus)
  const run = (q: string) => searchCorpus(corpus, bm25, q)

  it('finds the section for every question put in the document words, in the top three', async () => {
    const rows = await evaluate(
      run,
      cases.filter((c) => c.needs === 'words')
    )
    const misses = rows
      .filter((r) => r.rank < 0 || r.rank > 2)
      .map(
        (r) =>
          `${r.case.q} → wanted ${r.case.file} › ${r.case.section}, got ${r.results.map((x) => `${x.filename} › ${x.section}`).join(' | ') || 'nothing'}`
      )
    expect(misses).toEqual([])
  })

  it('puts the right section first for most of them', async () => {
    const rows = await evaluate(
      run,
      cases.filter((c) => c.needs === 'words')
    )
    const first = rows.filter((r) => r.rank === 0).length
    expect(first / rows.length).toBeGreaterThanOrEqual(0.8)
  })

  it('returns nothing for a question the documents do not cover', async () => {
    const rows = await evaluate(
      run,
      cases.filter((c) => c.none)
    )
    expect(rows.filter((r) => r.results.length > 0).map((r) => r.case.q)).toEqual([])
  })
})
