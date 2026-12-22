// @vitest-environment node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { SessionMetaRecord } from '@shared/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BackupWriter, extractBlobs, inspectArchive } from '../../../main/backup/archive'

vi.mock('@/platform', () => ({ default: {} }))

import { type ArchiveBridge, ExportDataItem, exportToArchive } from './export'
import { applyImport, type ImportDeps, prepareImport } from './import'

/** A whole profile: key-value storage, chat list, attachment folder. */
class Profile {
  kv = new Map<string, unknown>()
  meta = new Map<string, SessionMetaRecord>()
  blobsDir: string
  failOn: string | null = null
  constructor(root: string) {
    this.blobsDir = path.join(root, 'blobs')
    fs.mkdirSync(this.blobsDir, { recursive: true })
  }
  sources() {
    return {
      getAllKeys: async () => [...this.kv.keys()],
      getItem: async (k: string) => structuredClone(this.kv.get(k) ?? null),
      getChatList: async () => [...this.meta.values()],
    }
  }
  deps(archive: string | null): ImportDeps & { undoSaved: string | null } {
    const deps = {
      undoSaved: null as string | null,
      getAllKeys: async () => [...this.kv.keys()],
      getItem: async (k: string) => structuredClone(this.kv.get(k) ?? null),
      setItem: async (k: string, v: unknown) => {
        if (this.failOn === k) {
          this.failOn = null // fails once, so the rollback can write
          throw new Error(`write failed at ${k}`)
        }
        this.kv.set(k, structuredClone(v))
      },
      removeItem: async (k: string) => void this.kv.delete(k),
      chatMeta: {
        getById: async (id: string) => this.meta.get(id) ?? null,
        create: async (r: SessionMetaRecord) => void this.meta.set(r.id, r),
        delete: async (id: string) => void this.meta.delete(id),
      },
      importBlobs: archive
        ? async () => {
            const r = await extractBlobs(archive, this.blobsDir)
            fs.writeFileSync(path.join(this.blobsDir, '..', 'created.json'), JSON.stringify(r.created))
          }
        : undefined,
      undoBlobs: async () => {
        const file = path.join(this.blobsDir, '..', 'created.json')
        if (!fs.existsSync(file)) return
        for (const n of JSON.parse(fs.readFileSync(file, 'utf8')))
          fs.rmSync(path.join(this.blobsDir, n), { force: true })
      },
      saveUndo: async (json: string) => {
        deps.undoSaved = json
      },
    }
    return deps
  }
  files() {
    return Object.fromEntries(
      fs.readdirSync(this.blobsDir).map((n) => [n, fs.readFileSync(path.join(this.blobsDir, n), 'utf8')])
    )
  }
}

let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'roundtrip-'))
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

const chat = (id: string, text: string) => ({
  id,
  name: `Chat ${id}`,
  messages: [
    {
      id: `m-${id}`,
      role: 'user',
      contentParts: [
        { type: 'text', text },
        { type: 'image', storageKey: `picture:${id}` },
      ],
    },
  ],
})
const rec = (id: string): SessionMetaRecord =>
  ({ id, name: `Chat ${id}`, sortOrder: 5, createdAt: 9 }) as SessionMetaRecord

function source() {
  const p = new Profile(path.join(root, 'source'))
  p.kv.set('settings', { theme: 2, providers: { openai: { apiKey: 'sk-secret', apiHost: 'h' } } })
  p.kv.set('myCopilots', [{ id: 'c1', name: 'Copilot' }])
  p.kv.set('configVersion', 13)
  p.kv.set('configs', { uuid: 'install-id' })
  for (const id of ['a', 'b', 'c']) {
    p.kv.set(`session:${id}`, chat(id, `Привет ${id} — ünïcode ✓`))
    p.meta.set(id, rec(id))
  }
  fs.writeFileSync(path.join(p.blobsDir, 'picture_a'), 'data:image/png;base64,AAAA')
  fs.writeFileSync(path.join(p.blobsDir, 'file_b_m1_x'), 'long text '.repeat(20000))
  return p
}

/** The bridge the app uses, with the main process's BackupWriter behind it. */
function bridge(p: Profile, out: string): ArchiveBridge {
  let writer: BackupWriter
  let includeBlobs = true
  return {
    start: async (opts) => {
      includeBlobs = opts.includeBlobs
      writer = new BackupWriter(out)
      return { token: 't' }
    },
    chunk: async (_t, text) => writer.writeData(text),
    finish: async (_t, args) =>
      writer.finish({
        blobsDir: includeBlobs ? p.blobsDir : null,
        appVersion: 'test',
        items: args.items,
        counts: args.counts,
        skipped: args.skipped,
      }),
    abort: async () => writer.abort(),
  }
}

const ITEMS = [ExportDataItem.Setting, ExportDataItem.Conversations, ExportDataItem.Copilot]

describe('export -> import round trip', () => {
  it('restores chats, attachments, settings and copilots into a clean profile', async () => {
    const a = source()
    const out = path.join(root, 'backup.zip')
    const exported = await exportToArchive(ITEMS, true, a.sources(), bridge(a, out))
    if ('cancelled' in exported) throw new Error('cancelled')
    expect(exported.report).toMatchObject({ chats: 3, settings: true, copilots: true, skipped: [] })

    const b = new Profile(path.join(root, 'clean'))
    const { manifest, data } = await inspectArchive(out)
    const prepared = await prepareImport(
      JSON.parse(data),
      { getAllKeys: async () => [...b.kv.keys()], hasChat: async (id) => b.meta.has(id) },
      Object.keys(manifest.blobs).length
    )
    expect(prepared.plan.chats.newIds.sort()).toEqual(['a', 'b', 'c'])
    expect(await applyImport(prepared, b.deps(out))).toMatchObject({ ok: true })

    expect(b.kv.get('session:b')).toEqual(a.kv.get('session:b'))
    expect(b.kv.get('myCopilots')).toEqual(a.kv.get('myCopilots'))
    expect(b.kv.get('settings')).toMatchObject({ theme: 2 })
    expect(b.kv.has('configs')).toBe(false) // the install id stays with the install
    expect([...b.meta.keys()].sort()).toEqual(['a', 'b', 'c'])
    expect(b.files()).toEqual(a.files())
  })

  it('leaves the API keys out of the settings unless they are asked for', async () => {
    const a = source()
    const out = path.join(root, 'backup.zip')
    await exportToArchive(ITEMS, false, a.sources(), bridge(a, out))
    const { data, manifest } = await inspectArchive(out)
    expect(data).not.toContain('sk-secret')
    expect(Object.keys(manifest.blobs)).toEqual([]) // attachments left out on request
  })

  it('puts a profile back when the import fails after the attachments and chats were written', async () => {
    const a = source()
    const out = path.join(root, 'backup.zip')
    await exportToArchive(ITEMS, true, a.sources(), bridge(a, out))

    const b = new Profile(path.join(root, 'existing'))
    b.kv.set('settings', { theme: 0 })
    b.kv.set('session:a', chat('a', 'my own chat a'))
    b.meta.set('a', rec('a'))
    fs.writeFileSync(path.join(b.blobsDir, 'mine'), 'keep me')
    const before = { kv: structuredClone([...b.kv]), meta: [...b.meta.keys()], files: b.files() }

    const { manifest, data } = await inspectArchive(out)
    const prepared = await prepareImport(
      JSON.parse(data),
      { getAllKeys: async () => [...b.kv.keys()], hasChat: async (id) => b.meta.has(id) },
      Object.keys(manifest.blobs).length
    )
    b.failOn = 'settings' // the last write
    const result = await applyImport(prepared, b.deps(out))
    expect(result).toMatchObject({ ok: false, rolledBack: true })

    expect([...b.kv]).toEqual(before.kv)
    expect([...b.meta.keys()]).toEqual(before.meta)
    expect(b.files()).toEqual(before.files)
  })

  it('refuses an archive changed after the export, before anything is written', async () => {
    const a = source()
    const out = path.join(root, 'backup.zip')
    await exportToArchive(ITEMS, true, a.sources(), bridge(a, out))
    const bytes = fs.readFileSync(out)
    // flip one byte inside the stored (uncompressed) attachment
    const at = bytes.indexOf('data:image/png;base64,AAAA')
    expect(at).toBeGreaterThan(0)
    bytes[at + 20] = bytes[at + 20] ^ 0xff
    fs.writeFileSync(out, bytes as unknown as Uint8Array)
    await expect(inspectArchive(out)).rejects.toThrow(/damaged|checksum|crc|invalid/i)
  })
})

describe('highlights, bookmarks and books', () => {
  const highlight = (id: string) => ({ id, chapter: 1, text: id, prefix: '', suffix: '', createdAt: 1 })
  const marks = (id: string) => ({ '/book.epub': { highlights: [highlight(id)], bookmarks: [] } })

  async function restore(items: ExportDataItem[], into: Profile) {
    const from = new Profile(path.join(root, 'from'))
    from.kv.set('book-marks', marks('theirs'))
    from.kv.set('recent-books', [
      { path: '/book.epub', title: 'B', author: '', cover: '', chapter: 2, at: 0, progress: 0.2, openedAt: 1 },
    ])
    let json = ''
    const { createBackupExport } = await import('./export')
    const { generate, report } = createBackupExport(items, from.sources())
    for await (const piece of generate()) json += piece
    const prepared = await prepareImport(JSON.parse(json), {
      getAllKeys: async () => [...into.kv.keys()],
      hasChat: async () => false,
    }).catch(() => null)
    const deps = into.deps(null)
    if (prepared) expect((await applyImport(prepared, deps)).ok).toBe(true)
    return { report, plan: prepared?.plan, undo: deps.undoSaved, deps }
  }

  it('are added to the ones of this profile, and the undo takes them out again', async () => {
    const into = new Profile(path.join(root, 'into'))
    into.kv.set('book-marks', marks('mine'))
    const { report, plan, undo, deps } = await restore([ExportDataItem.Reading], into)
    expect(report.reading).toBe(true)
    expect(plan?.reading).toBe(true)
    const ids = () => (into.kv.get('book-marks') as ReturnType<typeof marks>)['/book.epub'].highlights.map((h) => h.id)
    expect(ids().sort()).toEqual(['mine', 'theirs'])
    expect(into.kv.get('recent-books')).toHaveLength(1)

    const { parseUndoLog, undoImport } = await import('./import')
    expect(await undoImport(parseUndoLog(undo)!, deps)).toEqual([])
    expect(ids()).toEqual(['mine'])
    expect(into.kv.has('recent-books')).toBe(false)
  })

  it('are left out when not asked for', async () => {
    const into = new Profile(path.join(root, 'into'))
    const { report, plan } = await restore([ExportDataItem.Conversations], into)
    expect(report.reading).toBeUndefined()
    expect(plan?.reading).toBeFalsy()
    expect(into.kv.has('book-marks')).toBe(false)
  })
})
