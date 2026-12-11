import { describe, expect, it, vi } from 'vitest'

vi.mock('@/platform', () => ({ default: {} }))

import {
  type ArchiveBridge,
  backupFilename,
  createBackupExport,
  ExportDataItem,
  type ExportSources,
  exportToArchive,
  shouldExportKey,
} from './export'

async function run(items: ExportDataItem[], sources: Partial<ExportSources>) {
  const full: ExportSources = {
    getAllKeys: async () => [],
    getItem: async () => null,
    getChatList: async () => [],
    ...sources,
  }
  const { generate, report } = createBackupExport(items, full, new Date('2026-12-05T10:00:00Z'))
  let text = ''
  for await (const chunk of generate()) text += chunk
  return { json: JSON.parse(text) as Record<string, unknown>, report }
}

const ALL = [ExportDataItem.Setting, ExportDataItem.Conversations, ExportDataItem.Copilot]

describe('notes in a backup', () => {
  it('go with the conversations: they are passages saved from them', () => {
    expect(shouldExportKey('notes', [ExportDataItem.Conversations])).toBe(true)
    expect(shouldExportKey('notes', [ExportDataItem.Setting, ExportDataItem.Copilot])).toBe(false)
  })
})

describe('shouldExportKey', () => {
  it('follows the chosen items', () => {
    expect(shouldExportKey('settings', [ExportDataItem.Setting])).toBe(true)
    expect(shouldExportKey('settings', [ExportDataItem.Copilot])).toBe(false)
    expect(shouldExportKey('session:abc', [ExportDataItem.Conversations])).toBe(true)
    expect(shouldExportKey('session:abc', [ExportDataItem.Setting])).toBe(false)
    expect(shouldExportKey('myCopilots', [ExportDataItem.Copilot])).toBe(true)
  })

  it('never exports the install id, the chat list key or unknown keys', () => {
    expect(shouldExportKey('configs', ALL)).toBe(false)
    expect(shouldExportKey('chat-sessions-list', ALL)).toBe(false)
    expect(shouldExportKey('something-else', ALL)).toBe(false)
    expect(shouldExportKey('configVersion', [])).toBe(true)
  })
})

describe('createBackupExport', () => {
  const data: Record<string, unknown> = {
    settings: { licenseKey: 'LK', providers: { openai: { apiKey: 'sk-1', apiHost: 'h' } } },
    myCopilots: [{ id: 1 }],
    'session:a': { id: 'a' },
    'session:b': { id: 'b' },
    configVersion: 13,
    configs: { uuid: 'x' },
  }

  it('writes the chosen data and counts it', async () => {
    const { json, report } = await run(ALL, {
      getAllKeys: async () => Object.keys(data),
      getItem: async (k) => data[k] ?? null,
      getChatList: async () => [{ id: 'a' }],
    })
    expect(
      Object.keys(json)
        .filter((k) => !k.startsWith('__'))
        .sort()
    ).toEqual(['chat-sessions-list', 'configVersion', 'myCopilots', 'session:a', 'session:b', 'settings'])
    expect(report).toEqual({ chats: 2, settings: true, copilots: true, skipped: [] })
    expect(json.__skipped).toEqual([])
    expect(json.__exported_at).toBe('2026-12-05T10:00:00.000Z')
  })

  it('removes keys from the settings unless they are asked for', async () => {
    const sources = { getAllKeys: async () => ['settings'], getItem: async (k: string) => data[k] ?? null }
    const without = (await run([ExportDataItem.Setting], sources)).json.settings as Record<string, unknown>
    expect(without.licenseKey).toBeUndefined()
    expect(JSON.stringify(without)).not.toContain('sk-1')
    const withKeys = (await run([ExportDataItem.Setting, ExportDataItem.Key], sources)).json.settings
    expect(JSON.stringify(withKeys)).toContain('sk-1')
  })

  it('lists a key it cannot read instead of dropping it silently', async () => {
    const { json, report } = await run(ALL, {
      getAllKeys: async () => ['session:a', 'session:b', 'settings'],
      getItem: async (k) => {
        if (k === 'session:b') throw new Error('disk error')
        return data[k] ?? null
      },
    })
    expect(report.skipped).toEqual([{ key: 'session:b', reason: 'disk error' }])
    expect(report.chats).toBe(1)
    expect(json.__skipped).toEqual([{ key: 'session:b', reason: 'disk error' }])
    expect(json['session:b']).toBeUndefined()
  })

  it('lists a chat list it cannot read', async () => {
    const { report } = await run(ALL, {
      getChatList: async () => {
        throw new Error('db locked')
      },
    })
    expect(report.skipped).toEqual([{ key: 'chat-sessions-list', reason: 'db locked' }])
  })

  it('stops, writing nothing, when the keys cannot be listed', async () => {
    const { generate } = createBackupExport(ALL, {
      getAllKeys: async () => {
        throw new Error('storage gone')
      },
      getItem: async () => null,
      getChatList: async () => [],
    })
    const chunks: string[] = []
    await expect(
      (async () => {
        for await (const c of generate()) chunks.push(c)
      })()
    ).rejects.toThrow('storage gone')
    expect(chunks).toEqual([])
  })
})

describe('backupFilename', () => {
  it('names the file after Rebox and the date', () => {
    expect(backupFilename(new Date(2026, 11, 5))).toBe('rebox-backup-2026-12-05.json')
  })
})

describe('exportToArchive', () => {
  const sources: ExportSources = {
    getAllKeys: async () => ['settings', 'session:a'],
    getItem: async (k) => (k === 'settings' ? { a: 1 } : { id: 'a', big: 'x'.repeat(3 * 1024 * 1024) }),
    getChatList: async () => [],
  }
  const result = { path: '/x.zip', size: 1, blobs: { count: 1, bytes: 5, unreadable: [{ name: 'f', reason: 'EIO' }] } }

  function bridge(over: Partial<ArchiveBridge> = {}) {
    const chunks: string[] = []
    const calls: string[] = []
    const b: ArchiveBridge = {
      start: async () => ({ token: 't' }),
      chunk: async (_t, text) => void chunks.push(text),
      finish: async (_t, args) => {
        calls.push(`finish:${args.counts.chats}:${args.skipped.length}`)
        return result
      },
      abort: async () => void calls.push('abort'),
      ...over,
    }
    return { b, chunks, calls }
  }

  it('sends valid JSON in pieces of about 1 MB and reports unreadable attachments', async () => {
    const { b, chunks, calls } = bridge()
    const r = await exportToArchive(ALL, true, sources, b)
    if ('cancelled' in r) throw new Error('unexpected')
    expect(chunks.length).toBeGreaterThan(1)
    const json = JSON.parse(chunks.join(''))
    expect(json.settings).toEqual({ a: 1 })
    expect(calls).toEqual(['finish:1:0'])
    expect(r.report.skipped).toEqual([{ key: 'blob:f', reason: 'EIO' }])
  })

  it('does nothing when the user cancels the save dialog', async () => {
    const { b, chunks } = bridge({ start: async () => ({ cancelled: true }) })
    expect(await exportToArchive(ALL, true, sources, b)).toEqual({ cancelled: true })
    expect(chunks).toEqual([])
  })

  it('aborts, so no partial file is left, when anything fails', async () => {
    const { b, calls } = bridge({
      chunk: async () => {
        throw new Error('disk full')
      },
    })
    await expect(exportToArchive(ALL, true, sources, b)).rejects.toThrow('disk full')
    expect(calls).toEqual(['abort'])
  })
})
