import type { BrowserWindow } from 'electron'
import { ipcMain } from 'electron'
import { getLogger } from './util'

const log = getLogger('app-updater')

/**
 * Rebox: automatic updates are disabled.
 *
 * Upstream pulled updates from chatboxai.app servers, which would silently replace this
 * build with the upstream app. We keep the IPC surface so the renderer keeps working,
 * but every check reports "no update available" and nothing is downloaded.
 * New versions are published on https://github.com/reproart/rebox/releases.
 */
export class AppUpdater {
  constructor(getWindow: () => BrowserWindow | null) {
    ipcMain.removeHandler('updater:check')
    ipcMain.handle('updater:check', async () => {
      const win = getWindow()
      if (win && !win.isDestroyed()) {
        win.webContents.send('updater:not-available')
      }
      return { started: true }
    })

    ipcMain.removeHandler('install-update')
    ipcMain.handle('install-update', () => {
      log.info('auto-update is disabled in Rebox')
    })
  }
}
