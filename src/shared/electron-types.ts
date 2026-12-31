/**
 * How a downloaded update gets installed:
 * replace — AppImage swapped in place, then restart; package-manager — deb via pkexec apt-get, then restart;
 * open — the installer (dmg / Setup.exe) opened with the system; folder — only shown in the file manager.
 */
export type UpdateInstallMode = 'replace' | 'package-manager' | 'open' | 'folder'

export interface UpdateAvailablePayload {
  version: string
  releaseUrl: string
  notes: string
  /** absent when the release has no build for this platform: then only the release page helps */
  assetName?: string
  assetSize?: number
  /** there is a build, but GitHub gave no checksum for it: Rebox does not install it itself */
  unverified?: boolean
  installMode: UpdateInstallMode
}

export interface UpdateDownloadedPayload {
  version: string
  path: string
  installMode: UpdateInstallMode
}

export interface UpdaterState {
  available: UpdateAvailablePayload | null
  downloaded: UpdateDownloadedPayload | null
  downloading: boolean
}

export interface FileParseProgress {
  filePath: string
  done: number
  total: number
}

import type { BridgeRequest, LocalApiStatus } from './local-api'
import type { MqttStatus, PublishLogEntry, Reaction, ReactionModelRun } from './reactions'
import type { TelegramIncoming, TelegramStatus } from './telegram'

export interface ElectronIPC {
  invoke: (channel: string, ...args: any[]) => Promise<any>
  getPathForFile: (file: File) => string
  onSystemThemeChange: (callback: () => void) => () => void
  onWindowMaximizedChanged: (callback: (_: Electron.IpcRendererEvent, windowMaximized: boolean) => void) => () => void
  onWindowShow: (callback: () => void) => () => void
  onWindowFocused: (callback: () => void) => () => void
  onUpdateDownloaded: (callback: () => void) => () => void
  addMcpStdioTransportEventListener: (transportId: string, event: string, callback?: (...args: any[]) => void) => void
  onNavigate: (callback: (path: string) => void) => () => void
  /** OCR progress of a file being parsed (PDF pages without a text layer) */
  onFileParseProgress: (callback: (data: FileParseProgress) => void) => () => void

  /** Telegram: a message from the linked account, to run in its chat */
  onTelegramIncoming: (callback: (data: TelegramIncoming) => void) => () => void
  onTelegramStatus: (callback: (data: TelegramStatus) => void) => () => void

  /** Reactions: the model's part of a run (see shared/reactions.ts), the list and the MQTT connection changed */
  onReactionsRunModel: (callback: (data: ReactionModelRun) => void) => () => void
  onReactionsChanged: (callback: (data: Reaction[]) => void) => () => void
  onReactionsStatus: (callback: (data: MqttStatus) => void) => () => void
  /** the journal of what Rebox published to MQTT, newest first */
  onMqttPublished: (callback: (data: PublishLogEntry[]) => void) => () => void

  /** Local API: a request for the window to answer, and the state of the server */
  onLocalApiRequest: (callback: (data: BridgeRequest) => void) => () => void
  onLocalApiStatus: (callback: (data: LocalApiStatus) => void) => () => void

  // Auto-updater events
  onUpdaterChecking: (callback: () => void) => () => void
  onUpdaterAvailable: (callback: (data: UpdateAvailablePayload) => void) => () => void
  onUpdaterNotAvailable: (callback: () => void) => () => void
  onUpdaterProgress: (
    callback: (data: { percent: number; bytesPerSecond: number; transferred: number; total: number }) => void
  ) => () => void
  onUpdaterDownloaded: (callback: (data: UpdateDownloadedPayload) => void) => () => void
  onUpdaterError: (callback: (data: { message: string }) => void) => () => void
}
