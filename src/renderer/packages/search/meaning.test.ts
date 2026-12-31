// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SearchItem } from './index'

vi.mock('@/platform', () => ({ default: { type: 'desktop' } }))

const { passagesOf, searchByMeaning } = await import('./meaning')

const item = (id: string, text: string): SearchItem => ({
  key: id,
  kind: 'message',
  id: 'c',
  messageId: id,
  title: 'c',
  text,
  at: 0,
})
const ITEMS = [
  item('a', 'what about some borscht tonight'),
  item('b', 'the car needs an oil change'),
  item('c', 'a soup recipe for the weekend'),
  item('d', 'ok'),
]

// "close" is what mentions soup or borscht
let model = true
const invoke = vi.fn(
  async (_channel: string, _query: string, texts: string[]): Promise<number[] | null> =>
    model ? texts.map((t) => (/borscht/.test(t) ? 0.8 : /soup/.test(t) ? 0.5 : 0.1)) : null
)
vi.stubGlobal('window', { electronAPI: { invoke } })

beforeEach(() => {
  model = true
  invoke.mockClear()
})

const run = async (query: string, items = ITEMS, limit?: number) =>
  (await searchByMeaning(query, items, { stale: () => false, limit }))?.map((h) => `${h.item.key} ${h.similarity}`)

describe('searching by meaning', () => {
  it('gives the close texts, the closest first', async () => {
    expect(await run('something to eat')).toEqual(['a 0.8', 'c 0.5'])
    expect(await run('something to eat', ITEMS, 1)).toEqual(['a 0.8'])
  })

  it('takes a weaker likeness only when the words found nothing', async () => {
    invoke.mockResolvedValueOnce([0.32, 0.2]).mockResolvedValueOnce([0.32, 0.2])
    const two = ITEMS.slice(0, 2)
    expect(await searchByMeaning('something', two, { stale: () => false })).toEqual([])
    expect(await searchByMeaning('something', two, { stale: () => false, alone: true })).toHaveLength(1)
  })

  it('says when there is no model, also when there is nothing to compare', async () => {
    model = false
    expect(await run('something to eat')).toBeUndefined()
    expect(await searchByMeaning('something', [], { stale: () => false })).toBeNull()
  })

  it('does not ask for a word that is too short', async () => {
    expect(await run('ab')).toEqual([])
    expect(invoke).not.toHaveBeenCalled()
  })

  it('gives the same words copied to another chat once, and a text once by its closest part', async () => {
    const twice = [item('a', 'what about some borscht'), item('b', 'what about some borscht')]
    expect(await run('something to eat', twice)).toEqual(['a 0.8'])
    const long = item('l', `a soup for the day\n\n${'word '.repeat(200)}\n\nthe best borscht of all`)
    const hits = await searchByMeaning('something to eat', [long], { stale: () => false })
    expect(hits?.map((h) => h.passage)).toEqual([expect.stringContaining('borscht')])
  })

  it('gives nothing when another search has begun', async () => {
    expect(await searchByMeaning('something to eat', ITEMS, { stale: () => true })).toEqual([])
  })

  it('cuts a long message into parts and drops the tiny ones', () => {
    const parts = passagesOf(`${'word '.repeat(400)}\n\nok`)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every((p) => p.length <= 800)).toBe(true)
    expect(passagesOf('ok')).toEqual([])
  })
})
