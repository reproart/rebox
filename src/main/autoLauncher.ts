import AutoLaunch from 'auto-launch'
import { app } from 'electron'
import { HIDDEN_ARG } from '../shared/background'
import { getSettings } from './store-node'
import { BRAND } from '../shared/brand'

// 开机自启动
let _autoLaunch: AutoLaunch | null = null

export function get() {
  if (!_autoLaunch) {
    // started so, Rebox knows it (--hidden) and need not show its window; macOS tells it by itself (startedAtLogin)
    _autoLaunch = new AutoLaunch({ name: BRAND.name, isHidden: process.platform !== 'darwin' })
  }
  return _autoLaunch
}

/** An entry made before it said "--hidden" is written again, once */
export async function refreshEntry() {
  if (getSettings().autoLaunch && (await get().isEnabled())) await get().enable()
}

export function startedAtLogin(): boolean {
  return process.platform === 'darwin' ? app.getLoginItemSettings().wasOpenedAtLogin : process.argv.includes(HIDDEN_ARG)
}

export async function sync() {
  const autoLaunch = get()
  const settings = getSettings()
  const isEnabled = await autoLaunch.isEnabled()
  if (!isEnabled && settings.autoLaunch) {
    await autoLaunch.enable()
    return
  }
  if (isEnabled && !settings.autoLaunch) {
    await autoLaunch.disable()
    return
  }
}

export async function ensure(enable: boolean) {
  const autoLaunch = get()
  const isEnabled = await autoLaunch.isEnabled()
  if (!isEnabled && enable) {
    await autoLaunch.enable()
    return
  }
  if (isEnabled && !enable) {
    await autoLaunch.disable()
    return
  }
}
