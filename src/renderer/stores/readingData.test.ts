// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const kv = new Map<string, unknown>()
let fail: 'read' | 'write' | null = null
vi.mock('@/storage', () => ({
  StorageKey: { BookMarks: 'book-marks', RecentBooks: 'recent-books' },
  default: {
    getItem: async (key: string, initial: unknown) => {
      if (fail === 'read') throw new Error('no database')
      return structuredClone(kv.get(key) ?? initial)
    },
    setItemNow: async (key: string, value: unknown) => {
      if (fail === 'write') throw new Error('disk full')
      kv.set(key, structuredClone(value))
    },
  },
}))
const toasts: string[] = []
vi.mock('./toastActions', () => ({ add: (text: string) => void toasts.push(text) }))
vi.mock('@/i18n', () => ({
  default: { t: (key: string, o: { error: string }) => key.replace('{{error}}', o.error) },
}))

const { initReadingData } = await import('./readingData')
const { uiStore } = await import('./uiStore')

const highlight = (id: string) => ({ id, chapter: 1, text: id, prefix: '', suffix: '', createdAt: 1 })
const saved = () => kv.get('book-marks') as Record<string, { highlights: { id: string }[] }>
const local = () => JSON.parse(localStorage.getItem('ui-store') ?? '{}').state
const settle = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  kv.clear()
  toasts.length = 0
  fail = null
  uiStore.setState({ bookMarks: {}, recentBooks: [], readingMoved: false })
})

describe('highlights, bookmarks and books in the storage', () => {
  it('move out of localStorage, and every change is saved from then on', async () => {
    uiStore.setState({ bookMarks: { '/a': { highlights: [highlight('old')], bookmarks: [] } } })
    expect(local().bookMarks['/a']).toBeTruthy()

    await initReadingData()
    expect(saved()['/a'].highlights.map((h) => h.id)).toEqual(['old'])
    expect(local().bookMarks).toBeUndefined()
    expect(local().recentBooks).toBeUndefined()
    expect(local().readingMoved).toBe(true)

    uiStore.getState().addBookHighlight('/a', highlight('new'))
    await settle()
    expect(saved()['/a'].highlights.map((h) => h.id)).toEqual(['old', 'new'])
  })

  it('are read back at the next start', async () => {
    kv.set('book-marks', { '/a': { highlights: [highlight('kept')], bookmarks: [] } })
    uiStore.setState({ readingMoved: true })
    await initReadingData()
    expect(uiStore.getState().bookMarks['/a'].highlights[0].id).toBe('kept')
  })

  it('stay in localStorage when the storage cannot take them, and the user is told', async () => {
    uiStore.setState({ bookMarks: { '/a': { highlights: [highlight('old')], bookmarks: [] } } })
    fail = 'write'
    await initReadingData()
    expect(local().bookMarks['/a']).toBeTruthy()
    expect(toasts[0]).toContain('disk full')
  })

  it('are not overwritten when they cannot be read', async () => {
    kv.set('book-marks', { '/a': { highlights: [highlight('kept')], bookmarks: [] } })
    uiStore.setState({ readingMoved: true })
    fail = 'read'
    await initReadingData()
    fail = null
    uiStore.getState().addBookHighlight('/b', highlight('later'))
    await settle()
    expect(Object.keys(saved())).toEqual(['/a'])
  })
})
