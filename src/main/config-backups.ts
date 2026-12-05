import fs from 'node:fs'
import { app, ipcMain } from 'electron'
import type { ConfigBackupInfo } from '../shared/config-backups'
import { isRussianUi, showQuestion } from './mcp/mcp-trust-electron'
import { backup, checkConfigValid, getBackups, getConfigPath } from './store-node'
import { getLogger } from './util'

const log = getLogger('config-backups')

/**
 * The automatic copies of config.json (settings, copilots; store-node.ts keeps them every 10
 * minutes to an hour for 30 days) made visible: a list, and a restore that the user confirms in a
 * native dialog. Chats are not in these copies. They live in the page's own storage.
 */

const MAX_LISTED = 100

function describe(filepath: string): Pick<ConfigBackupInfo, 'valid' | 'providers' | 'copilots'> {
  if (!checkConfigValid(filepath)) return { valid: false, providers: 0, copilots: 0 }
  try {
    const data = JSON.parse(fs.readFileSync(filepath, 'utf8')) as {
      settings?: { providers?: Record<string, unknown> }
      myCopilots?: unknown[]
    }
    return {
      valid: true,
      providers: Object.keys(data.settings?.providers ?? {}).length,
      copilots: Array.isArray(data.myCopilots) ? data.myCopilots.length : 0,
    }
  } catch {
    return { valid: false, providers: 0, copilots: 0 }
  }
}

export function listConfigBackups(): ConfigBackupInfo[] {
  return getBackups()
    .slice(-MAX_LISTED)
    .reverse()
    .map((b) => {
      let size = 0
      try {
        size = fs.statSync(b.filepath).size
      } catch {
        // gone since the listing
      }
      return { filename: b.filename, createdAt: b.dateMs, size, ...describe(b.filepath) }
    })
}

const TEXT = {
  en: {
    title: 'Restore settings from this copy?',
    detail: (when: string) =>
      `Settings and My Copilots will be replaced by the copy from ${when}. Chats are not affected. The current settings are saved as a copy first, and Rebox restarts.`,
    restore: 'Restore',
  },
  ru: {
    title: 'Восстановить настройки из этой копии?',
    detail: (when: string) =>
      `Настройки и «Мои копилоты» будут заменены копией от ${when}. Чаты не затрагиваются. Текущие настройки сначала сохранятся как копия, затем Rebox перезапустится.`,
    restore: 'Восстановить',
  },
}

export async function restoreConfigBackup(filename: unknown): Promise<{ ok: boolean; error?: string }> {
  // only a file from the list, never a path the page makes up
  const entry = typeof filename === 'string' ? getBackups().find((b) => b.filename === filename) : undefined
  if (!entry) return { ok: false, error: 'No such copy' }
  if (!checkConfigValid(entry.filepath)) return { ok: false, error: 'This copy is damaged and cannot be restored' }
  const t = isRussianUi() ? TEXT.ru : TEXT.en
  const when = new Date(entry.dateMs).toLocaleString(isRussianUi() ? 'ru-RU' : undefined)
  if (!(await showQuestion(t.title, t.detail(when), t.restore))) return { ok: false, error: 'cancelled' }
  try {
    // keep what is there now, so the restore can itself be undone from this list
    await backup()
    fs.copyFileSync(entry.filepath, getConfigPath())
  } catch (e) {
    log.error('restore failed', e)
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
  log.info('restored settings from', entry.filename)
  app.relaunch()
  app.quit()
  return { ok: true }
}

export function registerConfigBackupHandlers() {
  ipcMain.handle('config-backups:list', () => listConfigBackups())
  ipcMain.handle('config-backups:restore', (_event, filename: unknown) => restoreConfigBackup(filename))
}
