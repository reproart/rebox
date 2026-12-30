// Disable no-unused-vars, broken for spread args
/* eslint no-unused-vars: off */
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ElectronIPC } from 'src/shared/electron-types'
import { IPC_INVOKE_CHANNELS } from 'src/shared/ipc-channels'

const allowedChannels = new Set(IPC_INVOKE_CHANNELS)

// export type Channels = 'ipc-example';

function createListener<T extends unknown[]>(channel: string) {
  return (callback: (...args: T) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, ...args: T) => callback(...args)
    ipcRenderer.on(channel, handler)
    return () => ipcRenderer.removeListener(channel, handler)
  }
}

const electronHandler: ElectronIPC = {
  invoke: (channel: string, ...args: unknown[]) => {
    // only what the app itself calls (src/shared/ipc-channels.ts), not any channel the page names
    if (!allowedChannels.has(channel)) return Promise.reject(new Error(`IPC channel not allowed: ${channel}`))
    return ipcRenderer.invoke(channel, ...args)
  },
  getPathForFile: (file: File) => {
    const filePath = webUtils.getPathForFile(file)
    // the main process remembers paths the user handed over (see src/main/granted-paths.ts)
    if (filePath) ipcRenderer.send('file-path-granted', filePath)
    return filePath
  },
  onSystemThemeChange: (callback: () => void) => {
    ipcRenderer.on('system-theme-updated', callback)
    return () => ipcRenderer.off('system-theme-updated', callback)
  },
  onWindowMaximizedChanged: (callback: (_: Electron.IpcRendererEvent, windowMaximized: boolean) => void) => {
    ipcRenderer.on('window:maximized-changed', callback)
    return () => ipcRenderer.off('window:maximized-changed', callback)
  },
  onWindowFocused: (callback: (_: Electron.IpcRendererEvent) => void) => {
    ipcRenderer.on('window:focused', callback)
    return () => ipcRenderer.off('window:focused', callback)
  },
  onWindowShow: (callback: () => void) => {
    ipcRenderer.on('window-show', callback)
    return () => ipcRenderer.off('window-show', callback)
  },
  onUpdateDownloaded: (callback: () => void) => {
    ipcRenderer.on('update-downloaded', callback)
    return () => ipcRenderer.off('update-downloaded', callback)
  },
  addMcpStdioTransportEventListener: (transportId: string, event: string, callback?: (...args: any[]) => void) => {
    ipcRenderer.on(`mcp:stdio-transport:${transportId}:${event}`, (_event, ...args) => {
      callback?.(...args)
    })
  },
  onNavigate: (callback: (path: string) => void) => {
    const listener = (_event: unknown, path: string) => {
      callback(path)
    }
    ipcRenderer.on('navigate-to', listener)
    return () => ipcRenderer.off('navigate-to', listener)
  },

  onFileParseProgress: createListener('file-parse-progress'),

  // Telegram connector
  onTelegramIncoming: createListener('telegram:incoming'),
  onTelegramStatus: createListener('telegram:status-changed'),

  // Reactions: the model's part of a run, the list and the MQTT connection changed
  onReactionsRunModel: createListener('reactions:run-model'),
  onReactionsChanged: createListener('reactions:changed'),
  onReactionsStatus: createListener('reactions:status-changed'),
  onMqttPublished: createListener('reactions:published'),

  // Local API: a request for the window to answer, and the state of the server
  onLocalApiRequest: createListener('local-api:request'),
  onLocalApiStatus: createListener('local-api:status-changed'),

  // Auto-updater events
  onUpdaterChecking: createListener('updater:checking'),
  onUpdaterAvailable: createListener('updater:available'),
  onUpdaterNotAvailable: createListener('updater:not-available'),
  onUpdaterProgress: createListener('updater:progress'),
  onUpdaterDownloaded: createListener('updater:downloaded'),
  onUpdaterError: createListener('updater:error'),
}

contextBridge.exposeInMainWorld('electronAPI', electronHandler)
