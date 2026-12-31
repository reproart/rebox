import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, copyFile, rename } from 'node:fs/promises'
import path from 'node:path'
import type { BrowserWindow } from 'electron'
import { app, ipcMain, net, shell } from 'electron'
import type { UpdateAvailablePayload, UpdateInstallMode, UpdaterState } from '../shared/electron-types'
import { getSettings } from './store-node'
import { downloadAsset, findUpdate, type PackageKind, RELEASES_API, type UpdateInfo } from './update-check'
import { getLogger } from './util'

const log = getLogger('app-updater')

const FIRST_CHECK_DELAY_MS = 15_000
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000
const DEB_EXEC_PATH = '/opt/Rebox/rebox'

function packageKind(): PackageKind {
  if (process.platform === 'darwin') return 'dmg'
  if (process.platform === 'win32') return 'nsis'
  return process.env.APPIMAGE ? 'appimage' : 'deb'
}

function installMode(kind: PackageKind): UpdateInstallMode {
  if (kind === 'appimage') return 'replace'
  if (kind === 'deb') {
    // only an installed package can be upgraded in place; an unpacked build gets the file to handle by hand
    return process.execPath === DEB_EXEC_PATH && existsSync('/usr/bin/pkexec') ? 'package-manager' : 'folder'
  }
  return 'open'
}

/**
 * Rebox updates from GitHub Releases (https://github.com/reproart/rebox/releases).
 *
 * Upstream's electron-updater pulled from chatboxai.app servers and would replace this build
 * with the upstream app, so Rebox checks GitHub itself: on startup and once a day when
 * "Automatic updates" is on, or from the About page. Nothing is downloaded without a click;
 * the download is checked against the sha256 GitHub publishes for every asset, and a release without one is not
 * downloaded here at all: the user gets its page instead.
 */
export class AppUpdater {
  private readonly kind = packageKind()
  private readonly mode = installMode(this.kind)
  private available: UpdateInfo | null = null
  private downloaded: { version: string; path: string } | null = null
  private checking: Promise<void> | null = null
  private downloading = false

  constructor(private readonly getWindow: () => BrowserWindow | null) {
    const handle = (channel: string, fn: () => unknown) => {
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, fn)
    }
    handle('updater:check', () => {
      if (this.checking || this.downloading) return { started: false }
      void this.check(true)
      return { started: true }
    })
    handle('updater:get-state', () => this.state())
    handle('updater:download', () => {
      if (this.downloading || !this.available?.asset) return { started: false }
      void this.download()
      return { started: true }
    })
    handle('updater:show-in-folder', () => {
      if (this.downloaded) shell.showItemInFolder(this.downloaded.path)
    })
    handle('install-update', () => this.install())

    setTimeout(() => this.autoCheck(), FIRST_CHECK_DELAY_MS)
    setInterval(() => this.autoCheck(), CHECK_INTERVAL_MS)
  }

  private send(channel: string, payload?: unknown) {
    const win = this.getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }

  private availablePayload(info: UpdateInfo): UpdateAvailablePayload {
    return {
      version: info.version,
      releaseUrl: info.releaseUrl,
      notes: info.notes,
      assetName: info.asset?.name,
      assetSize: info.asset?.size,
      unverified: info.unverified,
      installMode: this.mode,
    }
  }

  private state(): UpdaterState {
    const downloaded =
      this.downloaded && this.downloaded.version === this.available?.version
        ? { ...this.downloaded, installMode: this.mode }
        : null
    return {
      available: this.available && this.availablePayload(this.available),
      downloaded,
      downloading: this.downloading,
    }
  }

  private autoCheck() {
    const settings = getSettings()
    if (settings.autoUpdate === false || settings.backgroundNetwork === false || this.downloading) return
    void this.check(false)
  }

  private check(manual: boolean): Promise<void> {
    this.checking ??= (async () => {
      if (manual) this.send('updater:checking')
      try {
        const res = await net.fetch(RELEASES_API, {
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': `Rebox/${app.getVersion()}` },
          signal: AbortSignal.timeout(20_000),
        })
        if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}`)
        const info = findUpdate(await res.json(), app.getVersion(), {
          beta: !!getSettings().betaUpdate,
          kind: this.kind,
          arch: process.arch,
        })
        this.available = info
        if (info) {
          log.info(`update available: ${app.getVersion()} → ${info.version} (${info.asset?.name ?? 'no asset'})`)
          this.send('updater:available', this.availablePayload(info))
          const { downloaded } = this.state()
          if (downloaded) this.send('updater:downloaded', downloaded)
        } else {
          this.send('updater:not-available')
        }
      } catch (e) {
        log.info('update check failed:', e)
        // a background check stays silent: no network is not worth a red banner
        if (manual) this.send('updater:error', { message: e instanceof Error ? e.message : String(e) })
      } finally {
        this.checking = null
      }
    })()
    return this.checking
  }

  private async download() {
    const info = this.available
    if (!info?.asset) return
    this.downloading = true
    try {
      const dest = path.join(app.getPath('downloads'), info.asset.name)
      await downloadAsset(
        (url, init) => net.fetch(url, init),
        info.asset,
        dest,
        (progress) => this.send('updater:progress', progress),
        { headers: { 'User-Agent': `Rebox/${app.getVersion()}` } }
      )
      this.downloaded = { version: info.version, path: dest }
      log.info(`update downloaded: ${dest}`)
      this.send('updater:downloaded', { version: info.version, path: dest, installMode: this.mode })
    } catch (e) {
      log.error('update download failed:', e)
      this.send('updater:error', { message: e instanceof Error ? e.message : String(e) })
    } finally {
      this.downloading = false
    }
  }

  private async install() {
    const downloaded = this.downloaded
    if (!downloaded) {
      if (this.available) await shell.openExternal(this.available.releaseUrl)
      return
    }
    switch (this.mode) {
      case 'replace': {
        // AppImage: swap the file in place (the running image stays mounted) and start the new one
        const target = process.env.APPIMAGE as string
        const tmp = `${target}.new`
        await copyFile(downloaded.path, tmp)
        await chmod(tmp, 0o755)
        await rename(tmp, target)
        app.relaunch({ execPath: target, args: process.argv.slice(1) })
        app.quit()
        return
      }
      case 'package-manager': {
        // deb: the package's preinst stops this process, so the installer runs detached and starts
        // the new version when it is done. pkexec shows the system password dialog.
        const child = spawn(
          'sh',
          [
            '-c',
            'pkexec apt-get install -y --allow-downgrades "$1" && exec "$2"',
            'rebox-update',
            downloaded.path,
            DEB_EXEC_PATH,
          ],
          { detached: true, stdio: 'ignore' }
        )
        child.on('exit', (code) => {
          // still alive, so the package was not installed (cancelled dialog: 126, no pkexec: 127)
          log.info(`deb install exited with ${code}`)
          if (code !== 0) {
            this.send('updater:error', {
              message: code === 126 ? 'Installation cancelled' : `Installation failed (exit code ${code})`,
            })
          }
        })
        child.unref()
        return
      }
      case 'open': {
        const error = await shell.openPath(downloaded.path)
        if (error) {
          shell.showItemInFolder(downloaded.path)
          return
        }
        // the Windows installer replaces files of a running app only after it exits
        if (process.platform === 'win32') setTimeout(() => app.quit(), 1500)
        return
      }
      default:
        shell.showItemInFolder(downloaded.path)
    }
  }
}
