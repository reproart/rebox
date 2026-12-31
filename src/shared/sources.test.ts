import { describe, expect, it } from 'vitest'
import {
  citedIn,
  claimBefore,
  createSourceRegistry,
  foundIn,
  shownSources,
  sourceLabels,
  splitCitations,
  withoutCitations,
  withSourceList,
} from './sources'

const known =
  (...n: number[]) =>
  (x: number) =>
    n.includes(x)
const hit = (source: number | undefined, fileId: number, chunk: number, section = 'Lease › Deposit') => ({
  ...(source === undefined ? {} : { source }),
  fileId,
  filename: `doc-${fileId}.pdf`,
  section,
  chunkIndexes: [chunk],
  chunkIndex: chunk,
  text: `text ${fileId}.${chunk}`,
})
const search = (...result: unknown[]) => ({ type: 'tool-call', toolName: 'query_knowledge_base', args: {}, result })
const answer = (text: string, ...parts: unknown[]) =>
  ({ contentParts: [...parts, { type: 'text', text }] }) as Parameters<typeof foundIn>[0]

describe('the numbers in a text', () => {
  it('are taken out at the word they stand after', () => {
    expect(splitCitations('In 10 days [3]. More', known(3))).toEqual(['In 10 days', 3, '. More'])
    expect(splitCitations('a [3][5], b [3, 5]', known(3, 5))).toEqual(['a', 3, 5, ', b', 3, 5])
    expect(splitCitations('a【3】 b [source 3] c [Источник 3] d 【3†file】', known(3))).toEqual([
      'a',
      3,
      ' b',
      3,
      ' c',
      3,
      ' d',
      3,
    ])
  })
  it('stay words when no source has them', () => {
    expect(splitCitations('a [7] b', known(3))).toEqual(['a [7] b'])
    expect(splitCitations('a [3, 7]', known(3))).toEqual(['a', 3, ' [7]'])
    expect(splitCitations('see [#3] and [x] and [^3]', known(3))).toEqual(['see [#3] and [x] and [^3]'])
  })
})

describe('the sources of an answer', () => {
  it('are the passages its tools gave it, each once', () => {
    const message = answer(
      '',
      search(hit(1, 5, 0), hit(2, 5, 3)),
      search(hit(1, 5, 0)),
      {
        type: 'tool-call',
        toolName: 'read_section',
        args: { fileId: 6 },
        result: { found: true, filename: 'b.md', section: '(intro)', chunkIndexes: [0, 1], text: 'x', source: 3 },
      },
      { type: 'tool-call', toolName: 'web_search', args: {}, result: [hit(9, 9, 9)] }
    )
    expect(foundIn(message).map((s) => [s.n, s.fileId, s.section])).toEqual([
      [1, 5, 'Lease › Deposit'],
      [2, 5, 'Lease › Deposit'],
      [3, 6, undefined],
    ])
  })

  it('are shown as cited in the order of the text, or all that was read when none is', () => {
    const parts = search(hit(1, 5, 0), hit(2, 6, 0), hit(3, 7, 0))
    expect(shownSources(answer('B [2]. A [1]. B [2]. C [8].', parts))).toMatchObject({
      cited: true,
      list: [{ n: 2 }, { n: 1 }],
    })
    expect(shownSources(answer('No numbers.', parts))).toMatchObject({ cited: false, list: [{}, {}, {}] })
    // an answer from before there were numbers
    expect(shownSources(answer('Old.', search(hit(undefined, 5, 0)))).list).toHaveLength(1)
    expect(shownSources(answer('No tools [1].')).list).toEqual([])
  })

  it('survive results that are not what is expected', () => {
    expect(foundIn(answer('', search(null, 'text', {}, { fileId: 'x' })))).toEqual([])
    expect(foundIn(answer('', { ...search(), result: 'An error' }))).toEqual([])
    expect(foundIn(answer('', { ...search(), result: { results: [], note: 'Nothing' } }))).toEqual([])
    expect(foundIn({})).toEqual([])
  })

  it('have the section in their name where the document is there twice', () => {
    const list = foundIn(answer('', search(hit(1, 5, 0), hit(2, 5, 3, 'Lease › End'), hit(3, 6, 0))))
    expect(sourceLabels(list)).toEqual(['doc-5: Deposit', 'doc-5: End', 'doc-6'])
  })
})

describe('an answer that leaves the app', () => {
  const message = answer('In 10 days [2].', search(hit(1, 5, 0), hit(2, 5, 3)))
  it('takes along what its numbers stand for', () => {
    expect(withSourceList('In 10 days [2].', message)).toBe('In 10 days [2].\n\n- [2] doc-5.pdf › Lease › Deposit')
    expect(withSourceList('Plain', answer('Plain', search(hit(1, 5, 0))))).toBe('Plain')
  })
  it('has none for a program', () => {
    expect(withoutCitations('In 10 days [2]. See [7].', message)).toBe('In 10 days. See [7].')
    expect(withoutCitations('a[1]', answer('a[1]'))).toBe('a[1]')
  })
})

describe('the statement before a number', () => {
  it('is the last sentence', () => {
    expect(claimBefore('First. The deposit is returned in 10 days')).toBe('The deposit is returned in 10 days')
    expect(claimBefore('One.\nTwo things.')).toBe('Two things.')
    expect(claimBefore('')).toBe('')
  })
})

describe('giving numbers', () => {
  const passage = (fileId: number, chunk: number, text = `text ${fileId}.${chunk}`) => ({
    fileId,
    filename: `doc-${fileId}.pdf`,
    text,
    chunks: [chunk],
  })
  it('goes on from the chat before, and a passage keeps its number', () => {
    const registry = createSourceRegistry([answer('[4]', search(hit(4, 5, 0)))])
    expect(registry.add(passage(5, 0))).toBe(4)
    expect(registry.add(passage(5, 1))).toBe(5)
    expect(registry.add(passage(5, 1))).toBe(5)
    // the document was changed: the same place says something else
    expect(registry.add(passage(5, 1, 'other'))).toBe(6)
  })
  it('keeps with an answer what it names from earlier answers', () => {
    const before = answer('[4]', search(hit(4, 5, 0)))
    const registry = createSourceRegistry([before])
    const n = registry.add(passage(6, 0))
    const next = answer(`Old [4], new [${n}], none [99]`, search(hit(n, 6, 0)))
    const taken = registry.takenBy(next)
    expect(taken?.map((s) => s.n)).toEqual([4])
    expect(citedIn({ ...next, sources: taken }).map((s) => s.n)).toEqual([4, n])
    expect(registry.takenBy(answer('Nothing'))).toBeUndefined()
    // and the one after that still knows it
    expect(createSourceRegistry([{ ...next, sources: taken }]).add(passage(5, 0))).toBe(4)
  })
})
