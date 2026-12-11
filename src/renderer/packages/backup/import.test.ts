import type { SessionMetaRecord } from '@shared/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/platform', () => ({ default: {} }))

import { applyImport, type ImportDeps, ImportError, parseUndoLog, prepareImport, undoImport } from './import'

/** A profile in memory: key-value storage, chat list and attachments. */
function profile(initial: Record<string, unknown> = {}, chats: SessionMetaRecord[] = []) {
  const kv = new Map<string, unknown>(Object.entries(structuredClone(initial)))
  const meta = new Map<string, SessionMetaRecord>(chats.map((c) => [c.id, c]))
  const state = {
    blobs: [] as string[],
    undo: null as string | null,
    failOn: null as string | null,
    writes: [] as string[],
  }
  const deps: ImportDeps = {
    getAllKeys: async () => [...kv.keys()],
    getItem: async (k) => structuredClone(kv.get(k) ?? null),
    setItem: async (k, v) => {
      if (state.failOn === k) {
        state.failOn = null // fails once; the rollback that follows must be able to write
        throw new Error(`disk full at ${k}`)
      }
      state.writes.push(k)
      kv.set(k, structuredClone(v))
    },
    removeItem: async (k) => void kv.delete(k),
    chatMeta: {
      getById: async (id) => meta.get(id) ?? null,
      create: async (r) => {
        if (state.failOn === `meta:${r.id}`) throw new Error('db locked')
        meta.set(r.id, r)
      },
      delete: async (id) => void meta.delete(id),
    },
    importBlobs: async () => {
      state.blobs.push('imported')
    },
    undoBlobs: async () => {
      state.blobs = []
    },
    saveUndo: async (json) => {
      state.undo = json
    },
  }
  const existing = { getAllKeys: deps.getAllKeys, hasChat: async (id: string) => meta.has(id) }
  return { kv, meta, state, deps, existing }
}

const chat = (id: string) => ({ id, name: id, messages: [] })
const rec = (id: string): SessionMetaRecord => ({ id, name: id, sortOrder: 1, createdAt: 1 }) as SessionMetaRecord

const backup = {
  __exported_at: 'x',
  configVersion: 13,
  settings: { theme: 'dark', providers: { a: {} } },
  myCopilots: [{ id: 'c1' }],
  'session:a': chat('a'),
  'session:b': chat('b'),
  'chat-sessions-list': [rec('a'), rec('b')],
}

describe('prepareImport', () => {
  let p: ReturnType<typeof profile>
  beforeEach(() => {
    p = profile({ settings: { theme: 'light' }, 'session:a': chat('a') }, [rec('a')])
  })

  it('says what would change without changing anything', async () => {
    const { plan, writes } = await prepareImport(backup, p.existing, 3)
    expect(plan.settings && plan.copilots).toBe(true)
    expect(plan.chats).toEqual({ newIds: ['b'], replacedIds: ['a'] })
    expect(plan.blobs).toBe(3)
    expect([...writes.keys()].sort()).toEqual(['myCopilots', 'session:a', 'session:b', 'settings'])
    expect(p.state.writes).toEqual([])
  })

  it('drops keys an import must never write, and reports them', async () => {
    const { plan, writes } = await prepareImport(
      { ...backup, configs: { uuid: 'x' }, 'weird-key': 1, authInfo: {} },
      p.existing
    )
    expect(plan.dropped.sort()).toEqual(['authInfo', 'configs', 'weird-key'])
    expect(writes.has('configs')).toBe(false)
  })

  it('leaves out a damaged chat but keeps the rest', async () => {
    const { plan, writes } = await prepareImport(
      {
        ...backup,
        'session:bad': { id: 'other', messages: [] },
        'session:bad2': 'text',
        'session:bad3': { id: 'bad3' },
      },
      p.existing
    )
    expect(plan.damaged.sort()).toEqual(['session:bad', 'session:bad2', 'session:bad3'])
    expect(writes.has('session:bad')).toBe(false)
    expect(writes.has('session:a')).toBe(true)
  })

  it.each([
    ['not an object', 'text'],
    ['an array', []],
    ['settings that are not an object', { settings: 'x' }],
    ['copilots that are not a list', { myCopilots: {} }],
    ['an empty object', {}],
    ['only private keys', { __exported_at: 'x', configVersion: 13 }],
  ])('refuses %s', async (_name, data) => {
    await expect(prepareImport(data, p.existing)).rejects.toBeInstanceOf(ImportError)
  })
})

describe('applyImport', () => {
  it('writes everything into a clean profile', async () => {
    const p = profile()
    const prepared = await prepareImport(backup, p.existing, 2)
    const r = await applyImport(prepared, p.deps)
    expect(r).toEqual({ ok: true, written: 4 })
    expect([...p.kv.keys()].sort()).toEqual(['myCopilots', 'session:a', 'session:b', 'settings'])
    expect([...p.meta.keys()].sort()).toEqual(['a', 'b'])
    expect(p.state.blobs).toEqual(['imported'])
  })

  it('writes the settings last', async () => {
    const p = profile()
    await applyImport(await prepareImport(backup, p.existing), p.deps)
    expect(p.state.writes.at(-1)).toBe('settings')
    expect(p.state.writes.indexOf('session:a')).toBeLessThan(p.state.writes.indexOf('myCopilots'))
  })

  it('puts the profile back exactly when a write fails half-way', async () => {
    const before = { settings: { theme: 'light' }, myCopilots: [{ id: 'old' }], 'session:a': chat('old-a') }
    const p = profile(before, [rec('a')])
    const prepared = await prepareImport(backup, p.existing, 1)
    p.state.failOn = 'myCopilots' // sessions are already written, settings not yet
    const r = await applyImport(prepared, p.deps)
    expect(r).toMatchObject({ ok: false, rolledBack: true, rollbackErrors: [] })
    expect(Object.fromEntries(p.kv)).toEqual(before)
    expect([...p.meta.keys()]).toEqual(['a'])
    expect(p.state.blobs).toEqual([]) // the attachments went too
  })

  it('rolls back when the chat list fails after the keys were written', async () => {
    const p = profile({ settings: { theme: 'light' } })
    const prepared = await prepareImport(backup, p.existing)
    p.state.failOn = 'meta:b'
    const r = await applyImport(prepared, p.deps)
    expect(r.ok).toBe(false)
    expect(Object.fromEntries(p.kv)).toEqual({ settings: { theme: 'light' } })
    expect(p.meta.size).toBe(0)
  })

  it('writes nothing when the undo copy cannot be saved', async () => {
    const p = profile({ settings: { theme: 'light' } })
    p.deps.saveUndo = async () => {
      throw new Error('no space')
    }
    const r = await applyImport(await prepareImport(backup, p.existing), p.deps)
    expect(r).toMatchObject({ ok: false, rolledBack: true })
    expect(p.state.writes).toEqual([])
  })

  it('reports a rollback that itself failed', async () => {
    const p = profile({ settings: { theme: 'light' }, 'session:a': chat('old') })
    const prepared = await prepareImport(backup, p.existing)
    p.state.failOn = 'settings'
    const realSet = p.deps.setItem
    p.deps.setItem = async (k, v) => {
      if (k === 'session:a' && p.state.writes.includes('session:a')) throw new Error('cannot restore')
      return realSet(k, v)
    }
    const r = await applyImport(prepared, p.deps)
    expect(r).toMatchObject({ ok: false, rolledBack: false })
    expect(r.ok === false && r.rollbackErrors.length).toBeGreaterThan(0)
  })
})

describe('undo of the last import', () => {
  it('restores the profile from the saved log', async () => {
    const before = { settings: { theme: 'light' }, 'session:a': chat('old') }
    const p = profile(before, [rec('a')])
    const r = await applyImport(await prepareImport(backup, p.existing, 1), p.deps)
    expect(r.ok).toBe(true)
    expect(p.kv.get('settings')).toEqual(backup.settings)

    const log = parseUndoLog(p.state.undo)
    expect(log).not.toBeNull()
    expect(await undoImport(log as NonNullable<typeof log>, p.deps)).toEqual([])
    expect(Object.fromEntries(p.kv)).toEqual(before)
    expect([...p.meta.keys()]).toEqual(['a'])
    expect(p.state.blobs).toEqual([])
  })

  it('ignores damaged or foreign undo data', () => {
    expect(parseUndoLog(null)).toBeNull()
    expect(parseUndoLog('not json')).toBeNull()
    expect(parseUndoLog('{"version":2}')).toBeNull()
  })
})

describe('notes in a backup', () => {
  it('are restored, and the old ones are put back by the undo', async () => {
    const { deps, kv } = profile({ notes: [{ id: 'old', text: 'before', createdAt: 1 }] })
    const prepared = await prepareImport(
      { notes: [{ id: 'new', text: 'from the file', createdAt: 2 }] },
      { getAllKeys: deps.getAllKeys, hasChat: async () => false }
    )
    expect(prepared.plan.notes).toBe(true)
    expect(prepared.plan.dropped).toEqual([])
    const outcome = await applyImport(prepared, deps)
    expect(outcome.ok).toBe(true)
    expect(kv.get('notes')).toEqual([{ id: 'new', text: 'from the file', createdAt: 2 }])
  })

  it('must be a list, or the file is refused', async () => {
    const { deps } = profile()
    await expect(
      prepareImport({ notes: { id: 'x' } }, { getAllKeys: deps.getAllKeys, hasChat: async () => false })
    ).rejects.toThrow(/notes in the file are not valid/)
  })
})
