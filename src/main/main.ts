// solve electron breaking changes, see https://www.electronjs.org/docs/latest/breaking-changes#behavior-changed-directory-databases-in-userdata-will-be-deleted
// since 1.21.0, and this NEEDS to be imported before any other module, specifically before `app` inited.
import './legacy-database-migration'

/* eslint global-require: off, no-console: off, promise/always-return: off */

/**
 * This module executes inside of electron's main process. You can start
 * electron renderer process from here and communicate with the other processes
 * through IPC.
 *
 * When running `npm run build` or `npm run build:main`, this file is compiled to
 * `./src/main.js` using webpack. This gives us some performance wins.
 */

import fs from 'node:fs'
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  Notification,
  nativeTheme,
  session,
  shell,
  Tray,
} from 'electron'
import electronDebug from 'electron-debug'
import log from 'electron-log/main'
import os from 'os'
import path from 'path'
// @ts-expect-error - source-map-support doesn't have type definitions
import * as sourceMapSupport from 'source-map-support'
import type { ShortcutSetting } from 'src/shared/types'
import { AppUpdater } from './app-updater'
import * as autoLauncher from './autoLauncher'
import { registerBackupHandlers } from './backup/ipc'
import { registerConfigBackupHandlers } from './config-backups'
import { handleDeepLink } from './deeplinks'
import { guardFiles } from './file-guard'
import { parseFile } from './file-parser'
import { grantPath } from './granted-paths'
import { registerKnowledgeBaseSourceHandlers } from './knowledge-base/source-ipc'
import { registerFilesHandlers } from './mcp/files-ipc'
import * as mcpIpc from './mcp/ipc-stdio-transport'
import { getMcpTrust, registerShellAutoRunHandlers } from './mcp/mcp-trust-electron'
import MenuBuilder from './menu'
import { registerOAuthHandlers } from './oauth'
import * as proxy from './proxy'
import { readability } from './readability'
import {
  delStoreBlob,
  getConfig,
  getSettings,
  getStoreBlob,
  listStoreBlobKeys,
  setStoreBlob,
  settingsSecrets,
  store,
} from './store-node'
import { initLocalApi, localApiWanted } from './local-api'
import { initReactions, reactionsWaiting } from './reactions'
import { initTelegram, telegramWanted } from './telegram'
import { isAppMicrophoneRequest, isAppNavigation, isOpenableLink } from './util'
import * as windowState from './window_state'
import { setOcrCacheDir } from './pdf/ocr-cache'
import { registerImageProtocol } from './answer-images-main'
import { registerAppSchemes, registerArtifactProtocol } from './artifact-protocol'
import { registerBookHandlers } from './books/books-ipc'
import { registerNotesFolderHandlers } from './notes-folder-ipc'
import { registerOpenFolderHandlers } from './open-folder'
import { registerVoiceHandlers } from './voice'
import { registerZimHandlers, stopKiwix } from './zim'
import {
  type BackgroundWork,
  backgroundStatus,
  cleanTasksReport,
  closeAction,
  closeQuestion,
  firstTimeNote,
  hasWork,
  langOf,
  type OnClose,
  type StoredBackground,
  trayTexts,
} from '../shared/background'
import { BRAND, isDeepLinkArg } from '../shared/brand'

const knowledgeBaseInitPromise = import('./knowledge-base/index.js')
  .then((mod) => mod.getInitPromise())
  .catch((error) => {
    log.error('[KB] Failed to initialize knowledge base during bootstrap:', error)
  })

const TRUTHY_ENV_VALUES = new Set(['1', 'true', 'yes', 'on'])

function initializeSessionAttachmentRagAfterAppReady() {
  return import('./session-attachment-rag/index.js')
    .then((mod) => mod.getInitPromise())
    .catch((error) => {
      log.error('[SessionAttachmentRAG] Failed to initialize during bootstrap:', error)
    })
}

function isTruthyEnv(value: string | undefined): boolean {
  if (!value) {
    return false
  }
  return TRUTHY_ENV_VALUES.has(value.trim().toLowerCase())
}

function detectContainerEnvironment(): boolean {
  if (process.env.CONTAINER === 'docker' || !!process.env.KUBERNETES_SERVICE_HOST) {
    return true
  }
  if (fs.existsSync('/.dockerenv')) {
    return true
  }
  try {
    const cgroup = fs.readFileSync('/proc/1/cgroup', 'utf8')
    return /docker|containerd|kubepods|podman|lxc/i.test(cgroup)
  } catch {
    return false
  }
}

type LinuxRuntimeFlags = {
  disableGpu: boolean
  disableDevShmUsage: boolean
}

function getLinuxRuntimeFlags(): LinuxRuntimeFlags {
  const forceGpu = isTruthyEnv(process.env.CHATBOX_FORCE_GPU)
  const forceDisableGpu = isTruthyEnv(process.env.CHATBOX_DISABLE_GPU)
  const isCI = isTruthyEnv(process.env.CI)
  const isContainer = detectContainerEnvironment()
  const hasDisplayServer = !!process.env.DISPLAY || !!process.env.WAYLAND_DISPLAY

  return {
    disableGpu: forceGpu ? false : forceDisableGpu || isCI || isContainer || !hasDisplayServer,
    disableDevShmUsage: isCI || isContainer,
  }
}

// The scheme HTML artifacts are shown from (src/main/artifact-protocol.ts); must be declared before the app is ready
registerAppSchemes()

// Linux startup compatibility flags:
// - Disable GPU only in constrained environments (CI/container/headless) or when explicitly requested.
// - Keep GPU enabled on normal Linux desktops for better rendering performance.
// - Use /tmp instead of /dev/shm only in CI/container environments.
// Must run before app.whenReady().
if (process.platform === 'linux') {
  const linuxRuntimeFlags = getLinuxRuntimeFlags()
  if (linuxRuntimeFlags.disableGpu) {
    app.disableHardwareAcceleration()
    app.commandLine.appendSwitch('disable-gpu')
  }
  if (linuxRuntimeFlags.disableDevShmUsage) {
    app.commandLine.appendSwitch('disable-dev-shm-usage')
  }
  const { disableGpu, disableDevShmUsage } = linuxRuntimeFlags
  log.info(`[Linux startup flags] disableGpu=${disableGpu}, disableDevShmUsage=${disableDevShmUsage}`)
}

// 这行代码是解决 Windows 通知的标题和图标不正确的问题，标题会错误显示成 electron.app.Chatbox
// 参考：https://stackoverflow.com/questions/65859634/notification-from-electron-shows-electron-app-electron
if (process.platform === 'win32') {
  app.setAppUserModelId(app.name)
}

const RESOURCES_PATH = app.isPackaged
  ? path.join(process.resourcesPath, 'assets')
  : path.join(__dirname, '../../assets')

const getAssetPath = (...paths: string[]): string => {
  return path.join(RESOURCES_PATH, ...paths)
}

// 开发环境使用 rebox-dev:// 协议，避免和正式版冲突
const PROTOCOL_SCHEME = process.defaultApp ? `${BRAND.protocol}-dev` : BRAND.protocol

if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(PROTOCOL_SCHEME, process.execPath, [path.resolve(process.argv[1])])
  }
} else {
  app.setAsDefaultProtocolClient(PROTOCOL_SCHEME)
}

log.info(`📱 URL Scheme registered: ${PROTOCOL_SCHEME}://`)

// --------- 全局变量 ---------

let mainWindow: BrowserWindow | null = null
let telegramConnector: ReturnType<typeof initTelegram> | null = null
let tray: Tray | null = null

// --------- 快捷键 ---------

/**
 * 将渲染层的 shortcut 转化成 electron 支持的格式
 * react-hotkeys-hook 的快捷键格式参考： https://react-hotkeys-hook.vercel.app/docs/documentation/useHotkeys/basic-usage#modifiers--special-keys
 * Electron 的快捷键格式参考： https://www.electronjs.org/docs/latest/api/accelerator
 */
function normalizeShortcut(shortcut: string) {
  if (!shortcut) {
    return ''
  }
  let keys = shortcut.split('+')
  keys = keys.map((key) => {
    switch (key) {
      case 'mod':
        return 'CommandOrControl'
      case 'option':
        return 'Alt'
      case 'backquote':
        return '`'
      default:
        return key
    }
  })
  return keys.join('+')
}

/**
 * 检查快捷键是否有效
 * @param shortcut 快捷键字符串
 * @returns 是否为有效的快捷键
 */
function isValidShortcut(shortcut: string): boolean {
  if (!shortcut) {
    return false
  }
  const keys = shortcut.split('+')
  // 检查是否至少包含一个非修饰键
  const hasNonModifier = keys.some((key) => {
    const normalizedKey = key.trim().toLowerCase()
    return ![
      'mod',
      'command',
      'cmd',
      'control',
      'ctrl',
      'commandorcontrol',
      'option',
      'alt',
      'shift',
      'super',
    ].includes(normalizedKey)
  })
  return hasNonModifier
}

function registerShortcuts(shortcutSetting?: ShortcutSetting) {
  if (!shortcutSetting) {
    shortcutSetting = getSettings().shortcuts
  }
  if (!shortcutSetting) {
    return
  }
  try {
    const quickToggle = normalizeShortcut(shortcutSetting.quickToggle)
    if (isValidShortcut(quickToggle)) {
      globalShortcut.register(quickToggle, () => showOrHideWindow())
    }
  } catch (error) {
    log.error('Failed to register shortcut [windowQuickToggle]:', error)
  }
}

function unregisterShortcuts() {
  return globalShortcut.unregisterAll()
}

// --------- Tray 图标 ---------

function trayMenu() {
  const texts = trayTexts(language(), background().tasks, Date.now())
  return Menu.buildFromTemplate([
    ...(texts.next ? [{ label: texts.next, enabled: false }, { type: 'separator' as const }] : []),
    {
      label: texts.show,
      click: showOrHideWindow,
      accelerator: getSettings().shortcuts.quickToggle,
    },
    {
      label: texts.exit,
      click: () => app.quit(),
      accelerator: 'Command+Q',
    },
  ])
}

function createTray() {
  let iconPath = getAssetPath('icon.png')
  if (process.platform === 'darwin') {
    // 生成 iconTemplate.png 的命令
    // gm convert -background none ./iconTemplateRawPreview.png -resize 130% -gravity center -extent 512x512 iconTemplateRaw.png
    // gm convert ./iconTemplateRaw.png -colorspace gray -negate -threshold 50% -resize 16x16 -units PixelsPerInch -density 72 iconTemplate.png
    // gm convert ./iconTemplateRaw.png -colorspace gray -negate -threshold 50% -resize 64x64 -units PixelsPerInch -density 144 iconTemplate@2x.png
    iconPath = getAssetPath('iconTemplate.png')
  } else if (process.platform === 'win32') {
    iconPath = getAssetPath('icon.ico')
  }
  tray = new Tray(iconPath)
  tray.setToolTip(BRAND.name)
  tray.setContextMenu(trayMenu())
  tray.on('double-click', showOrHideWindow)
  return tray
}

function ensureTray() {
  if (tray) {
    log.info('tray: already exists')
    return tray
  }
  try {
    createTray()
    log.info('tray: created')
  } catch (e) {
    log.error('tray: failed to create', e)
  }
}

function destroyTray() {
  if (!tray) {
    log.info('tray: skip destroy because it does not exist')
    return
  }
  try {
    tray.destroy()
    tray = null
    log.info('tray: destroyed')
  } catch (e) {
    log.error('tray: failed to destroy', e)
  }
}

// --------- 开发模式 ---------

if (process.env.NODE_ENV === 'production') {
  sourceMapSupport.install()
}

const isDebug = process.env.NODE_ENV === 'development' || process.env.DEBUG_PROD === 'true'

if (isDebug) {
  electronDebug()
}

// const installExtensions = async () => {
//     const installer = require('electron-devtools-installer')
//     const forceDownload = !!process.env.UPGRADE_EXTENSIONS
//     const extensions = ['REACT_DEVELOPER_TOOLS']

//     return installer
//         .default(
//             extensions.map((name) => installer[name]),
//             forceDownload
//         )
//         .catch(console.log)
// }

// --------- Working with the window closed (see shared/background.ts) ---------

const BACKGROUND_KEY = 'background' as never
/** set when the app is on its way out: no window may stand in the way then */
let quitting = false
/** the first window of an app that was started with the computer need not come up */
let startedQuietly = false

const background = () => (store.get(BACKGROUND_KEY) as StoredBackground | undefined) ?? {}
const saveBackground = (change: Partial<StoredBackground>) =>
  store.set(BACKGROUND_KEY, { ...background(), ...change } as never)
const language = () => langOf(getSettings().language)

function backgroundWork(): BackgroundWork {
  return {
    tasks: background().tasks?.count ?? 0,
    reactions: reactionsWaiting(),
    telegram: telegramWanted(),
    api: localApiWanted(),
  }
}

const onWindowClose = () =>
  closeAction({ platform: process.platform, quitting, onClose: background().onClose, work: backgroundWork() })

function hideWindow(win: BrowserWindow) {
  // hidden in full screen, macOS leaves a black screen behind
  if (process.platform === 'darwin' && win.isFullScreen()) {
    win.once('leave-full-screen', () => win.hide())
    win.setFullScreen(false)
  } else win.hide()
}

/** The first time only: that the app goes on, with what, and how to quit it */
function tellItGoesOn() {
  if (background().told) return
  saveBackground({ told: true })
  try {
    if (!Notification.isSupported()) return
    const note = new Notification({ ...firstTimeNote(backgroundWork(), language(), process.platform), silent: true })
    note.on('click', () => showWindow())
    note.show()
  } catch (e) {
    log.warn('background: the note was not shown', e)
  }
}

let asking = false
async function askOnClose(win: BrowserWindow) {
  if (asking) return
  asking = true
  try {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      ...closeQuestion(backgroundWork(), language()),
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    })
    // closed without an answer: the window stays, and closing it asks again
    if (response !== 0 && response !== 1) return
    // the answer said it all, no note is needed
    saveBackground({ onClose: response === 0 ? 'stay' : 'quit', told: true })
    if (response === 1) app.quit()
    else if (!win.isDestroyed()) hideWindow(win)
  } finally {
    asking = false
  }
}

/** A page nobody sees gets its timers once a minute; what works in it must not be slowed down */
function keepPageAwake(win: BrowserWindow, awake: boolean) {
  if (!win.isDestroyed()) win.webContents.setBackgroundThrottling(!awake)
}

function showWindow() {
  if (!mainWindow) return void createWindow()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

// --------- 窗口管理 ---------

async function createWindow() {
  if (isDebug) {
    // 不在安装 DEBUG 浏览器插件。可能不兼容，所以不如直接在网页里debug
    // await installExtensions()
  }

  const [state] = windowState.getState()

  mainWindow = new BrowserWindow({
    show: false,
    // remove the default titlebar
    titleBarStyle: 'hidden',
    // expose window controlls in Windows/Linux
    frame: false,
    trafficLightPosition: { x: 10, y: 14 },
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: windowState.minWidth,
    minHeight: windowState.minHeight,
    icon: getAssetPath('icon.png'),
    webPreferences: {
      spellcheck: true,
      // Providers and local servers are asked by the page itself, and not all of them allow a web page to. Today `true`
      // would change nothing: a page from a file may do all this anyway (see file-guard.ts, which refuses it the disk)
      webSecurity: false,
      allowRunningInsecureContent: false,
      // Electron's defaults today, written down so that they stay: the page has no Node, and the preload's
      // contextBridge is the only way out of it
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: app.isPackaged
        ? path.join(__dirname, '../preload/index.js')
        : path.join(__dirname, '../../out/preload/index.js'),
    },
  })

  guardFiles(mainWindow.webContents.session)

  // Load the local URL for development or the local
  // html file for production
  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  mainWindow.on('ready-to-show', () => {
    if (!mainWindow) {
      throw new Error('"mainWindow" is not defined')
    }
    if (startedQuietly && onWindowClose() === 'hide') {
      // started with the computer and has work to do: it does it without coming up
      if (state.mode === windowState.WindowMode.Maximized) mainWindow.once('show', () => mainWindow?.maximize())
      keepPageAwake(mainWindow, true)
    } else if (process.env.START_MINIMIZED) {
      mainWindow.minimize()
    } else {
      if (state.mode === windowState.WindowMode.Maximized) {
        mainWindow.maximize()
      }
      if (state.mode === windowState.WindowMode.Fullscreen) {
        mainWindow.setFullScreen(true)
      }
      mainWindow.show()
    }
    startedQuietly = false
  })

  // 窗口关闭时保存窗口大小与位置
  mainWindow.on('close', (event) => {
    if (!mainWindow) return
    windowState.saveState(mainWindow)
    const action = onWindowClose()
    if (action === 'close') return
    event.preventDefault()
    if (action === 'ask') return void askOnClose(mainWindow)
    hideWindow(mainWindow)
    tellItGoesOn()
  })

  for (const event of ['hide', 'minimize'] as const)
    mainWindow.on(event as 'hide', () => {
      if (mainWindow) keepPageAwake(mainWindow, hasWork(backgroundWork()))
    })
  for (const event of ['show', 'restore'] as const)
    mainWindow.on(event as 'show', () => {
      if (mainWindow) keepPageAwake(mainWindow, false)
    })
  // Windows is shutting down: a hidden window must not hold it up
  mainWindow.on('query-session-end', () => {
    quitting = true
  })

  mainWindow.on('closed', () => {
    mainWindow = null
    telegramConnector?.windowGone()
  })

  // Send maximized state changes to renderer
  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximized-changed', true)
  })

  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximized-changed', false)
  })

  mainWindow.on('focus', () => {
    mainWindow?.webContents.send('window:focused')
  })

  const menuBuilder = new MenuBuilder(mainWindow)
  menuBuilder.buildMenu()

  // Open urls in the user's browser
  // Rebox: target=_blank links come from model replies and artifacts too, so only web and mail links open
  mainWindow.webContents.setWindowOpenHandler((edata) => {
    if (isOpenableLink(edata.url)) {
      void shell.openExternal(edata.url)
    } else {
      log.warn('window open: refused a link that is not http, https or mailto')
    }
    return { action: 'deny' }
  })

  // The microphone (voice input) is for the app's own page only, audio only; capturing the screen is for nobody (the app
  // has no use for it, and from Electron 45 it is asked for apart from `media`); other permissions stay as they were
  const appUrl = () => mainWindow?.webContents.getURL() ?? ''
  mainWindow.webContents.session.setPermissionRequestHandler((_wc, permission, callback, details) => {
    if (permission === 'display-capture') return callback(false)
    if (permission === 'media') {
      const d = details as { mediaTypes?: string[]; requestingUrl?: string }
      return callback(
        isAppMicrophoneRequest({ permission, mediaTypes: d.mediaTypes, requestingUrl: d.requestingUrl }, appUrl())
      )
    }
    callback(true)
  })
  mainWindow.webContents.session.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) => {
    if ((permission as string) === 'display-capture') return false
    if (permission === 'media') {
      const d = details as { mediaType?: string; requestingUrl?: string }
      return isAppMicrophoneRequest(
        {
          permission,
          mediaTypes: d.mediaType ? [d.mediaType] : ['audio'],
          requestingUrl: d.requestingUrl ?? requestingOrigin,
        },
        appUrl()
      )
    }
    return true
  })

  // What the page's Content-Security-Policy refuses is written to the log, so that a feature it breaks can be found
  mainWindow.webContents.on('console-message', (event) => {
    const message = (event as unknown as { message?: string }).message ?? ''
    if (message.includes('Content Security Policy')) log.warn(`csp: ${message.slice(0, 300)}`)
  })

  // The window stays on the app's own page: a link or a drop that would take it elsewhere opens in the browser
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isAppNavigation(url, mainWindow?.webContents.getURL() ?? '')) return
    event.preventDefault()
    if (isOpenableLink(url)) void shell.openExternal(url)
    else log.warn('navigation: refused a target that is not the app page, http, https or mailto')
  })

  // 隐藏 Windows, Linux 应用顶部的菜单栏
  // https://www.computerhope.com/jargon/m/menubar.htm
  mainWindow.setMenuBarVisibility(false)

  // 网络问题
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        // 'Content-Security-Policy': ['default-src \'self\'']
        // 'Content-Security-Policy': ['*'], // 为了支持代理
      },
    })
  })

  // 监听系统主题更新
  nativeTheme.on('updated', () => {
    mainWindow?.webContents.send('system-theme-updated')
  })

  return mainWindow
}

async function showOrHideWindow() {
  if (!mainWindow) {
    await createWindow()
    return
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore()
    mainWindow.focus()
    mainWindow.webContents.send('window-show')
  } else if (mainWindow?.isFocused()) {
    // 解决MacOS全屏下隐藏将黑屏的问题
    if (mainWindow.isFullScreen()) {
      mainWindow.setFullScreen(false)
    }
    mainWindow.hide()
    // mainWindow.minimize()
  } else {
    // 解决MacOS下无法聚焦的问题
    mainWindow.hide()
    mainWindow.show()
    mainWindow.focus()
    // 解决MacOS全屏下无法聚焦的问题
    mainWindow.webContents.send('window-show')
  }
}

// --------- 应用管理 ---------

app.on('before-quit', () => {
  quitting = true
})

const gotTheLock = app.isPackaged ? app.requestSingleInstanceLock() : true

if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', async (event, commandLine, workingDirectory) => {
    // on windows and linux, the deep link is passed in the command line
    const url = commandLine.find(isDeepLinkArg)

    if (url) {
      // Deep Link 场景：总是显示并聚焦窗口
      if (!mainWindow) {
        // 窗口未创建，立即创建
        await createWindow()
      }

      if (mainWindow) {
        if (mainWindow.isMinimized()) {
          mainWindow.restore()
        }
        mainWindow.show()
        mainWindow.focus()

        // 确保窗口加载完成后再处理 Deep Link
        if (mainWindow.webContents.isLoading()) {
          mainWindow.webContents.once('did-finish-load', () => {
            if (mainWindow) {
              handleDeepLink(mainWindow, url)
            }
          })
        } else {
          handleDeepLink(mainWindow, url)
        }
      }
    } else {
      // 非 Deep Link 场景：切换显示/隐藏
      await showOrHideWindow()
    }
  })

  app.on('window-all-closed', () => {
    // macOS keeps the app alive in the dock and Windows has a reliable tray icon.
    // On Linux the tray is often invisible (e.g. GNOME without the AppIndicator extension),
    // so a window-less background process can't be reached or quit; it also blocks new
    // launches via the single-instance lock. Hiding the window (quick-toggle shortcut,
    // tray "Show/Hide") still keeps the app running, and so does closing it, when the user has said
    // so and there is work to do (see shared/background.ts); a window that really closes quits.
    if (process.platform === 'linux') {
      app.quit()
    }
  })

  app
    .whenReady()
    .then(async () => {
      await knowledgeBaseInitPromise
      registerArtifactProtocol()
      registerImageProtocol()
      // recognized pages of scanned PDFs are kept here (pdf/ocr-cache.ts), so nothing is paid for twice
      setOcrCacheDir(path.join(app.getPath('userData'), 'ocr-cache'))
      startedQuietly = autoLauncher.startedAtLogin()
      await createWindow()
      if (!isDebug && !background().loginEntry) {
        void autoLauncher
          .refreshEntry()
          .then(() => saveBackground({ loginEntry: true }))
          .catch((e) => log.warn('auto launch: the entry was not refreshed', e))
      }
      telegramConnector = initTelegram(() => mainWindow)
      initLocalApi(() => mainWindow)
      initReactions({
        getWindow: () => mainWindow,
        notifyTelegram: async (text) => (await telegramConnector?.notify(text.slice(0, 20_000))) === true,
      })
      await initializeSessionAttachmentRagAfterAppReady()
      ensureTray()
      // Remove this if your app does not use auto updates
      // eslint-disable-next-line
      new AppUpdater(() => mainWindow)

      // 处理启动时的 Deep Link (Windows/Linux)
      // macOS 会通过 open-url 事件处理，不需要在这里处理
      if (process.platform !== 'darwin') {
        const url = process.argv.find(isDeepLinkArg)
        if (url && mainWindow) {
          // 确保窗口加载完成后再处理 Deep Link
          if (mainWindow.webContents.isLoading()) {
            mainWindow.webContents.once('did-finish-load', () => {
              if (mainWindow) {
                handleDeepLink(mainWindow, url)
              }
            })
          } else {
            handleDeepLink(mainWindow, url)
          }
        }
      }
      app.on('activate', () => {
        // On macOS it's common to re-create a window in the app when the
        // dock icon is clicked and there are no other windows open.
        if (mainWindow === null) {
          createWindow()
        }
        if (mainWindow && !mainWindow.isVisible()) {
          mainWindow.show()
          mainWindow.focus()
        }
      })
      // 监听窗口大小位置变化的代码，很大程度参考了 VSCODE 的实现 /Users/benn/Documents/w/vscode/src/vs/platform/windows/electron-main/windowsStateHandler.ts
      // When a window looses focus, save all windows state. This allows to
      // prevent loss of window-state data when OS is restarted without properly
      // shutting down the application (https://github.com/microsoft/vscode/issues/87171)
      app.on('browser-window-blur', () => {
        if (mainWindow) {
          windowState.saveState(mainWindow)
        }
      })
      registerShortcuts()
      proxy.init()
      app.on('will-quit', () => {
        try {
          unregisterShortcuts()
        } catch (e) {
          log.error('shortcut: failed to unregister', e)
        }
        mcpIpc.closeAllTransports()
        void stopKiwix()
        destroyTray()
      })
      app.on('before-quit', () => {
        destroyTray()
      })
    })
    .catch((err: unknown) => log.error('App initialization failed:', err))
}

// macos uses this event to handle deep links
app.on('open-url', async (_event, url) => {
  if (!mainWindow) {
    // 窗口未创建，立即创建
    await createWindow()
  }

  if (mainWindow) {
    if (mainWindow.isMinimized()) {
      mainWindow.restore()
    }
    mainWindow.show()
    mainWindow.focus()

    // 确保窗口加载完成后再处理 Deep Link
    if (mainWindow.webContents.isLoading()) {
      mainWindow.webContents.once('did-finish-load', () => {
        if (mainWindow) {
          handleDeepLink(mainWindow, url)
        }
      })
    } else {
      handleDeepLink(mainWindow, url)
    }
  }
})

// --------- IPC 监听 ---------

ipcMain.handle('secrets:status', () => ({ encrypted: settingsSecrets.encrypted(), platform: process.platform }))
ipcMain.handle('getStoreValue', (event, key) => {
  return store.get(key)
})
ipcMain.handle('setStoreValue', (event, key, dataJson) => {
  // 仅在传输层用 JSON 序列化，存储层用原生数据，避免存储层 JSON 损坏后无法自动处理的情况
  const data = JSON.parse(dataJson)
  return store.set(key, data)
})
ipcMain.handle('delStoreValue', (event, key) => {
  return store.delete(key)
})
ipcMain.handle('getAllStoreValues', (event) => {
  return JSON.stringify(store.store)
})
ipcMain.handle('getAllStoreKeys', (event) => {
  return Object.keys(store.store)
})
ipcMain.handle('setAllStoreValues', (event, dataJson) => {
  const data = JSON.parse(dataJson)
  store.store = { ...store.store, ...data }
})

ipcMain.handle('getStoreBlob', async (event, key) => {
  return getStoreBlob(key)
})
ipcMain.handle('setStoreBlob', async (event, key, value: string) => {
  return setStoreBlob(key, value)
})
ipcMain.handle('delStoreBlob', async (event, key) => {
  return delStoreBlob(key)
})
ipcMain.handle('listStoreBlobKeys', async (event) => {
  return listStoreBlobKeys()
})

ipcMain.handle('getVersion', () => {
  return app.getVersion()
})
ipcMain.handle('getPlatform', () => {
  return process.platform
})
ipcMain.handle('getArch', () => {
  return process.arch
})
ipcMain.handle('getHostname', () => {
  return os.hostname()
})
ipcMain.handle('getDeviceName', () => {
  if (process.platform === 'darwin') {
    try {
      const { execSync } = require('child_process')
      const computerName = execSync('scutil --get ComputerName', { encoding: 'utf8' }).trim()
      return computerName || os.hostname()
    } catch (error) {
      return os.hostname()
    }
  } else if (process.platform === 'win32') {
    return process.env.COMPUTERNAME || os.hostname()
  } else {
    return os.hostname()
  }
})
ipcMain.handle('getLocale', () => {
  try {
    return app.getLocale()
  } catch (e: unknown) {
    return ''
  }
})
ipcMain.handle('openLink', (event, link) => {
  // Rebox: a link can come from what the model or a web page wrote, so only web and mail links open
  if (typeof link !== 'string' || !isOpenableLink(link)) {
    log.warn('openLink: refused a link that is not http, https or mailto')
    return
  }
  return shell.openExternal(link)
})
ipcMain.handle('ensureShortcutConfig', (event, json) => {
  const config: ShortcutSetting = JSON.parse(json)
  unregisterShortcuts()
  registerShortcuts(config)
})

ipcMain.handle('shouldUseDarkColors', () => nativeTheme.shouldUseDarkColors)

ipcMain.handle('ensureProxy', (event, json) => {
  const config: { proxy?: string } = JSON.parse(json)
  proxy.ensure(config.proxy)
})

ipcMain.handle('relaunch', () => {
  app.relaunch()
  app.quit()
})

ipcMain.handle('getConfig', (event) => {
  return getConfig()
})

ipcMain.handle('getSettings', (event) => {
  return getSettings()
})

ipcMain.handle('shouldShowAboutDialogWhenStartUp', (event) => {
  const currentVersion = app.getVersion()
  if (store.get('lastShownAboutDialogVersion', '') === currentVersion) {
    return false
  }
  store.set('lastShownAboutDialogVersion', currentVersion)
  return true
})

ipcMain.handle('appLog', (event, dataJson) => {
  const data: { level: string; message: string } = JSON.parse(dataJson)
  data.message = 'APP_LOG: ' + data.message
  switch (data.level) {
    case 'info':
      log.info(data.message)
      break
    case 'error':
      log.error(data.message)
      break
    default:
      log.info(data.message)
  }
})

ipcMain.handle('exportLogs', async () => {
  try {
    const fsPromises = await import('fs/promises')
    const logPath = log.transports.file.getFile()?.path
    if (!logPath) {
      return ''
    }
    const content = await fsPromises.readFile(logPath, 'utf-8')
    return content
  } catch (error) {
    log.error('Failed to export logs:', error)
    return ''
  }
})

ipcMain.handle('clearLogs', async () => {
  try {
    const fsPromises = await import('fs/promises')
    const logPath = log.transports.file.getFile()?.path
    if (logPath) {
      await fsPromises.writeFile(logPath, '', 'utf-8')
    }
  } catch (error) {
    log.error('Failed to clear logs:', error)
  }
})

ipcMain.handle('ensureAutoLaunch', (event, enable: boolean) => {
  if (isDebug) {
    log.info('ensureAutoLaunch: skip by debug mode')
    return
  }
  return autoLauncher.ensure(enable)
})

/** Scanned pages recognized per chat attachment; larger scans belong in a knowledge base */
const CHAT_OCR_MAX_PAGES = 50

/** Chat attachments being read now, by path: removing the attachment stops its recognition of scanned pages */
const activeFileParses = new Map<string, AbortController>()

ipcMain.handle('parseFileLocally:cancel', (_event, filePath: string) => {
  activeFileParses.get(filePath)?.abort()
})

ipcMain.handle('parseFileLocally', async (event, dataJSON: string) => {
  const params: { filePath: string } = JSON.parse(dataJSON)
  const abort = new AbortController()
  activeFileParses.set(params.filePath, abort)
  try {
    const data = await parseFile(params.filePath, {
      // PDF pages without a text layer are recognized with the OCR model from Default Models
      pdfOcr: {
        getModel: async () => (await import('./knowledge-base/model-providers')).getOcrModel(),
        maxPages: CHAT_OCR_MAX_PAGES,
        signal: abort.signal,
        onProgress: (done, total) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send('file-parse-progress', { filePath: params.filePath, done, total })
          }
        },
      },
    })
    return JSON.stringify({ text: data, isSupported: true })
  } catch (e) {
    if (abort.signal.aborted) {
      log.info(`parseFileLocally canceled: "${params.filePath}"`)
      return JSON.stringify({ isSupported: false, errorCode: 'parsing_cancelled' })
    }
    log.error(`parseFileLocally failed: "${params.filePath}"`, e)
    const errorCode =
      (e as Error)?.name === 'ScannedPdfError'
        ? 'scanned_pdf_needs_ocr_model'
        : (e as Error)?.message?.startsWith('Vision model')
          ? 'scanned_pdf_ocr_failed'
          : undefined
    return JSON.stringify({ isSupported: false, errorCode })
  } finally {
    if (activeFileParses.get(params.filePath) === abort) activeFileParses.delete(params.filePath)
  }
})

// Paths from a file dialog or a drop, reported by the preload; the page has no `send`, so it cannot add any
ipcMain.on('file-path-granted', (_event, filePath: unknown) => {
  if (typeof filePath === 'string') grantPath(filePath)
})

ipcMain.handle('parseUrl', async (event, url: string) => {
  // Rebox: parse links locally instead of via upstream cors-proxy
  const result = await readability(url)
  const key = `parseUrl-${crypto.randomUUID()}`
  await setStoreBlob(key, result.text)
  return JSON.stringify({ key, title: result.title })
})

// Rebox: local page reader for the model's parse_link tool (any search provider, no third-party API).
// Unlike `parseUrl` (links the user attaches) it refuses private addresses, see web-fetch/ssrf-guard.ts
const webFetchRequests = new Map<string, AbortController>()

ipcMain.handle('web-fetch', async (_event, url: string, requestId: string, opts?: { render?: boolean }) => {
  const controller = new AbortController()
  webFetchRequests.set(requestId, controller)
  try {
    const { webFetch } = await import('./web-fetch')
    const result = await webFetch(url, {
      signal: controller.signal,
      parseDocument: (filePath) => parseFile(filePath),
      // pages built by scripts or refused to plain clients open in a hidden, sandboxed window
      renderPage: opts?.render === false ? undefined : (await import('./web-fetch/render-page')).renderPage,
    })
    return { ok: true as const, ...result }
  } catch (e) {
    log.warn(`web-fetch failed: ${url}`, e)
    return { ok: false as const, error: (e as Error)?.message || String(e) }
  } finally {
    webFetchRequests.delete(requestId)
  }
})

ipcMain.handle('web-fetch:cancel', (_event, requestId: string) => {
  webFetchRequests.get(requestId)?.abort()
})

ipcMain.handle('isFullscreen', () => {
  return mainWindow?.isFullScreen() || false
})

ipcMain.handle('setFullscreen', (event, enable: boolean) => {
  if (!mainWindow) {
    return
  }
  if (enable) {
    mainWindow.setFullScreen(true)
  } else {
    // 解决MacOS全屏下隐藏将黑屏的问题
    if (mainWindow.isFullScreen()) {
      mainWindow.setFullScreen(false)
    }
    mainWindow.hide()
  }
})

ipcMain.handle('switch-theme', (event, theme: 'dark' | 'light') => {
  if (!mainWindow || process.platform !== 'darwin' || typeof mainWindow.setTitleBarOverlay !== 'function') {
    return
  }
  mainWindow.setTitleBarOverlay({
    color: theme === 'dark' ? '#282828' : 'white',
    symbolColor: theme === 'dark' ? 'white' : 'black',
  })
})

ipcMain.handle('dialog:openDirectory', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openDirectory', 'createDirectory'],
    title: 'Select Working Directory',
  })
  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true }
  }
  // a folder picked here by the user may be shared with the Files tools without another question
  getMcpTrust().trustFolder(result.filePaths[0])
  return { canceled: false, path: result.filePaths[0] }
})

ipcMain.handle('background:status', () => backgroundStatus(background(), process.platform, backgroundWork()))
ipcMain.handle('background:choose', (_event, onClose: OnClose) => {
  if (onClose === 'stay' || onClose === 'quit') saveBackground({ onClose })
  return backgroundStatus(background(), process.platform, backgroundWork())
})
ipcMain.handle('background:tasks', (_event, raw: unknown) => {
  const tasks = cleanTasksReport(raw)
  if (!tasks) return
  saveBackground({ tasks })
  tray?.setContextMenu(trayMenu())
})
ipcMain.handle('background:show', () => showWindow())

ipcMain.handle('window:minimize', () => {
  mainWindow?.minimize()
})

ipcMain.handle('window:maximize', () => {
  mainWindow?.maximize()
})

ipcMain.handle('window:unmaximize', () => {
  mainWindow?.unmaximize()
})

ipcMain.handle('window:close', () => {
  mainWindow?.close()
})

ipcMain.handle('window:is-maximized', () => {
  return mainWindow?.isMaximized()
})

registerZimHandlers()
registerVoiceHandlers()
registerOpenFolderHandlers()
registerNotesFolderHandlers()
registerBookHandlers()
registerShellAutoRunHandlers()
registerFilesHandlers()
registerConfigBackupHandlers()
registerBackupHandlers()
registerKnowledgeBaseSourceHandlers()
registerOAuthHandlers()
