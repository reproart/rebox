// @vitest-environment node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const relaunch = vi.fn()
const quit = vi.fn()
const ask = vi.fn()
const backupFn = vi.fn()
let dir = ''
let files: { filename: string; filepath: string; dateMs: number }[] = []

vi.mock('electron', () => ({ app: { relaunch: () => relaunch(), quit: () => quit() }, ipcMain: { handle: vi.fn() } }))
vi.mock('./mcp/mcp-trust-electron', () => ({
  isRussianUi: () => false,
  showQuestion: (...args: unknown[]) => ask(...args),
}))
vi.mock('./util', () => ({ getLogger: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn() }) }))
vi.mock('./store-node', () => ({
  backup: () => backupFn(),
  getBackups: () => files,
  getConfigPath: () => path.join(dir, 'config.json'),
  checkConfigValid: (p: string) => {
    try {
      JSON.parse(fs.readFileSync(p, 'utf8'))
      return true
    } catch {
      return false
    }
  },
}))

import { listConfigBackups, restoreConfigBackup } from './config-backups'

const entry = (name: string, content: string, dateMs: number) => {
  const filepath = path.join(dir, name)
  fs.writeFileSync(filepath, content)
  return { filename: name, filepath, dateMs }
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfgbak-'))
  fs.writeFileSync(path.join(dir, 'config.json'), '{"settings":{"current":true}}')
  files = [
    entry('config-backup-old.json', '{"settings":{"providers":{"a":{}}},"myCopilots":[{},{}]}', 1000),
    entry('config-backup-bad.json', '{ not json', 2000),
  ]
  for (const f of [relaunch, quit, ask, backupFn]) f.mockReset()
})

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('listConfigBackups', () => {
  it('lists the newest first and says what is inside and whether it is usable', () => {
    const list = listConfigBackups()
    expect(list.map((b) => b.filename)).toEqual(['config-backup-bad.json', 'config-backup-old.json'])
    expect(list[0].valid).toBe(false)
    expect(list[1]).toMatchObject({ valid: true, providers: 1, copilots: 2 })
  })
})

describe('restoreConfigBackup', () => {
  it('refuses a name that is not in the list, including paths', async () => {
    for (const name of ['../config.json', '/etc/passwd', 'config-backup-nope.json', 42, undefined]) {
      expect((await restoreConfigBackup(name)).ok).toBe(false)
    }
    expect(ask).not.toHaveBeenCalled()
  })

  it('refuses a damaged copy without asking', async () => {
    const r = await restoreConfigBackup('config-backup-bad.json')
    expect(r.ok).toBe(false)
    expect(ask).not.toHaveBeenCalled()
  })

  it('changes nothing when the user says no', async () => {
    ask.mockResolvedValue(false)
    const r = await restoreConfigBackup('config-backup-old.json')
    expect(r).toEqual({ ok: false, error: 'cancelled' })
    expect(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).toContain('current')
    expect(backupFn).not.toHaveBeenCalled()
    expect(relaunch).not.toHaveBeenCalled()
  })

  it('saves the current settings first, restores the copy and restarts', async () => {
    ask.mockResolvedValue(true)
    const order: string[] = []
    backupFn.mockImplementation(() => {
      order.push(`backup:${fs.readFileSync(path.join(dir, 'config.json'), 'utf8').includes('current')}`)
    })
    relaunch.mockImplementation(() => order.push('relaunch'))
    const r = await restoreConfigBackup('config-backup-old.json')
    expect(r.ok).toBe(true)
    expect(order).toEqual(['backup:true', 'relaunch']) // the backup saw the old current file
    expect(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).toContain('providers')
    expect(quit).toHaveBeenCalled()
  })
})
