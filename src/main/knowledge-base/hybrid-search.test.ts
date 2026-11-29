import { describe, expect, it } from 'vitest'
import {
  buildBm25,
  type CorpusChunk,
  expandToSections,
  fuseRankings,
  gateHybrid,
  outlineOf,
  queryAnchor,
  searchBm25,
  stemWord,
} from './hybrid-search'

const corpus: CorpusChunk[] = [
  {
    fileId: 1,
    filename: 'notes.md',
    chunkIndex: 0,
    section: 'Борщ',
    sectionIndex: 0,
    text: 'Свёклу натереть и потушить с томатной пастой.',
  },
  { fileId: 1, filename: 'notes.md', chunkIndex: 1, section: 'Борщ', sectionIndex: 0, text: 'Подавать со сметаной.' },
  {
    fileId: 1,
    filename: 'notes.md',
    chunkIndex: 2,
    section: 'vLLM',
    sectionIndex: 1,
    text: 'Флаг --enable-auto-tool-choice включает вызовы инструментов.',
  },
  {
    fileId: 1,
    filename: 'notes.md',
    chunkIndex: 3,
    section: 'Рига',
    sectionIndex: 2,
    text: 'Рига основана в 1201 году.',
  },
]
const index = buildBm25(corpus.map((c) => `${c.section}\n${c.text}`))

describe('BM25', () => {
  it('ranks exact word matches and knows which query words the corpus lacks', () => {
    expect(searchBm25(index, 'рига 1201')[0].doc).toBe(3)
    // "когда" is a stopword; "ангина" is informative but unknown to the corpus
    expect(queryAnchor(index, 'когда основана рига ангина')).toEqual({
      terms: ['основа', 'риг'],
      absent: ['ангин'],
    })
    expect(queryAnchor(index, 'рецепт пиццы').terms).toEqual([])
  })

  it('matches word forms through stemming (ru/en)', () => {
    expect(stemWord('борща')).toBe(stemWord('борщ'))
    expect(stemWord('testing')).toBe('test')
    expect(stemWord('1201')).toBe('1201')
    const idx = buildBm25(['Рецепт борща со сметаной', 'Running the tests'])
    expect(searchBm25(idx, 'борщ')[0].doc).toBe(0)
    expect(searchBm25(idx, 'test run')[0].doc).toBe(1)
    expect(queryAnchor(idx, 'борщ')).toEqual({ terms: ['борщ'], absent: [] })
  })
})

describe('gateHybrid', () => {
  it('passes by meaning (cosine) or by words (top BM25 rank + covers all words), and drops the rest', () => {
    // vector search found the borscht chunk with high cosine and the Riga chunk with low cosine
    const fused = fuseRankings(index, 'enable-auto-tool-choice', [
      { doc: 0, cosine: 0.6 },
      { doc: 3, cosine: 0.1 },
    ])
    const { kept, best } = gateHybrid(fused, 0.35, 3)
    expect(best).toBe(0.6)
    // both are rank 0 in their own list (equal RRF), so compare as a set
    // 2 = exact words without a vector hit
    expect(kept.map((k) => `${k.doc}:${k.by}`).sort()).toEqual(['0:meaning', '2:words'])
  })

  it('an unrelated query with low cosines returns nothing', () => {
    const fused = fuseRankings(index, 'рецепт пиццы', [
      { doc: 0, cosine: 0.2 },
      { doc: 3, cosine: 0.15 },
    ])
    expect(gateHybrid(fused, 0.35, 5).kept).toEqual([])
  })

  it('without a threshold (provider models) keeps the fused order', () => {
    const fused = fuseRankings(index, 'рига', [{ doc: 1, cosine: 0.05 }])
    expect(
      gateHybrid(fused, null, 5)
        .kept.map((k) => k.doc)
        .sort()
    ).toEqual([1, 3])
  })

  it('a query word missing from the corpus blocks the word gate', () => {
    const fused = fuseRankings(index, 'рига ангина', [])
    expect(fused.every((c) => !c.covers)).toBe(true)
  })
})

describe('expandToSections', () => {
  it('returns whole sections once, or just the chunk when the section is too long', () => {
    const hits = [
      { doc: 1, score: 1, relevance: 0.5, lexicalRank: -1, covers: false, by: 'meaning' as const },
      { doc: 0, score: 0.9, relevance: 0.5, lexicalRank: -1, covers: false, by: 'meaning' as const },
    ]
    const [r] = expandToSections(corpus, hits)
    expect(r).toMatchObject({ section: 'Борщ', chunkIndexes: [0, 1], wholeSection: true })
    expect(r.text).toBe(`${corpus[0].text}\n\n${corpus[1].text}`)
    expect(expandToSections(corpus, hits)).toHaveLength(1) // same section twice → once
    expect(expandToSections(corpus, hits, 10)[0]).toMatchObject({
      chunkIndexes: [1],
      wholeSection: false,
      text: corpus[1].text,
    })
  })

  it('outline lists sections in order', () => {
    expect(outlineOf(corpus, 1).map((s) => [s.section, s.chunks])).toEqual([
      ['Борщ', [0, 1]],
      ['vLLM', [2]],
      ['Рига', [3]],
    ])
  })
})
