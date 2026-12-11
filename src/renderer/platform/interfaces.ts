/** biome-ignore-all lint/suspicious/noExplicitAny: <any> */

import type { BackupExportResult, BackupManifest } from '@shared/backup'
import type { ConfigBackupInfo } from '@shared/config-backups'
import type { UpdateAvailablePayload, UpdateDownloadedPayload, UpdaterState } from '@shared/electron-types'
import type { FilesChangePreview, FilesUndoStatus } from '@shared/mcp-files'
import type { Config, Language, Settings, ShortcutSetting } from '@shared/types'
import type { ImageGenerationStorage } from '@/storage/ImageGenerationStorage'
import type { SessionMetaStorage } from '@/storage/SessionMetaStorage'
import type { KnowledgeBaseController } from './knowledge-base/interface'
import type { SessionAttachmentRagController } from './session-attachment-rag/interface'

export type PlatformType = 'web' | 'desktop' | 'mobile'

export interface Storage {
  getStorageType(): string
  setStoreValue(key: string, value: any): Promise<void>
  getStoreValue(key: string): Promise<any>
  delStoreValue(key: string): Promise<void>
  getAllStoreValues(): Promise<{ [key: string]: any }>
  getAllStoreKeys(): Promise<string[]>
  setAllStoreValues(data: { [key: string]: any }): Promise<void>
}

export interface Platform extends Storage {
  type: PlatformType

  exporter: Exporter

  // 系统相关

  getVersion(): Promise<string>
  getPlatform(): Promise<string>
  getArch(): Promise<string>
  shouldUseDarkColors(): Promise<boolean>
  onSystemThemeChange(callback: () => void): () => void
  onWindowShow(callback: () => void): () => void
  onWindowFocused(callback: () => void): () => void
  onUpdateDownloaded(callback: () => void): () => void
  onUpdaterChecking?(callback: () => void): () => void
  onUpdaterAvailable?(callback: (data: UpdateAvailablePayload) => void): () => void
  onUpdaterNotAvailable?(callback: () => void): () => void
  onUpdaterProgress?(
    callback: (data: { percent: number; bytesPerSecond: number; transferred: number; total: number }) => void
  ): () => void
  onUpdaterDownloaded?(callback: (data: UpdateDownloadedPayload) => void): () => void
  onUpdaterError?(callback: (data: { message: string }) => void): () => void
  checkForUpdate?(): Promise<{ started: boolean }>
  getUpdaterState?(): Promise<UpdaterState>
  downloadUpdate?(): Promise<{ started: boolean }>
  showUpdateInFolder?(): Promise<void>
  onNavigate?(callback: (path: string) => void): () => void
  openLink(url: string): Promise<void>
  getDeviceName(): Promise<string>
  getInstanceName(): Promise<string>
  getLocale(): Promise<Language>
  ensureShortcutConfig(config: ShortcutSetting): Promise<void>
  ensureProxyConfig(config: { proxy?: string }): Promise<void>
  relaunch(): Promise<void>

  // 数据配置

  getConfig(): Promise<Config>
  getSettings(): Promise<Settings>

  // Blob 存储

  getStoreBlob(key: string): Promise<string | null>
  setStoreBlob(key: string, value: string): Promise<void>
  delStoreBlob(key: string): Promise<void>
  listStoreBlobKeys(): Promise<string[]>

  // 追踪

  // 通知
  shouldShowAboutDialogWhenStartUp(): Promise<boolean>

  appLog(level: string, message: string): Promise<void>

  // 日志导出与管理
  exportLogs(): Promise<string> // 返回日志内容
  clearLogs(): Promise<void> // 清空日志

  ensureAutoLaunch(enable: boolean): Promise<void>

  parseFileLocally(file: File): Promise<{ key?: string; isSupported: boolean; errorCode?: string }>
  getLocalFilePath(file: File): string
  readLocalFileContent?(filePath: string): Promise<string | null>

  // Parse file using MinerU service (Desktop only)
  parseFileWithMineru?(
    file: File,
    apiToken: string
  ): Promise<{ success: boolean; content?: string; error?: string; cancelled?: boolean }>

  // Stop the recognition of scanned pages of a file being read (Desktop only)
  cancelFileParse?(filePath: string): Promise<void>

  // Cancel MinerU parsing task (Desktop only)
  cancelMineruParse?(filePath: string): Promise<{ success: boolean; error?: string }>

  // parseUrl(url: string): Promise<{ key: string, title: string }>

  isFullscreen(): Promise<boolean>
  setFullscreen(enabled: boolean): Promise<void>
  installUpdate(): Promise<void>

  getKnowledgeBaseController(): KnowledgeBaseController
  getSessionAttachmentRagController(): SessionAttachmentRagController

  getImageGenerationStorage(): ImageGenerationStorage

  getSessionMetaStorage(): SessionMetaStorage

  // Directory dialog (Desktop only)
  openDirectoryDialog?(): Promise<{ canceled: boolean; path?: string }>

  // Built-in Files server: diff preview and reverting changes (Desktop only)
  filesPreviewChange?(folders: string[], toolName: string, args: unknown): Promise<FilesChangePreview | null>
  filesUndoStatus?(id: string): Promise<FilesUndoStatus>
  filesRevert?(id: string): Promise<{ ok: boolean; error?: string }>
  /** Shell runs without the per-run question; turning it on is confirmed in a native dialog */
  shellGetAutoRun?(): Promise<boolean>
  shellSetAutoRun?(on: boolean): Promise<boolean>
  /** Backups as zip archives with attachments (Desktop only); see src/main/backup/ipc.ts */
  backupBlobsInfo?(): Promise<{ count: number; bytes: number }>
  backupExportStart?(opts: { includeBlobs: boolean }): Promise<{ token?: string; cancelled?: true; error?: string }>
  backupExportChunk?(token: string, text: string): Promise<void>
  backupExportFinish?(
    token: string,
    args: {
      items: string[]
      counts: { chats: number; settings: boolean; copilots: boolean }
      skipped: { key: string; reason: string }[]
    }
  ): Promise<BackupExportResult>
  backupExportAbort?(token: string): Promise<void>
  backupInspect?(
    file: string
  ): Promise<{ ok: true; manifest: BackupManifest; data: string } | { ok: false; error: string }>
  backupImportBlobs?(
    file: string
  ): Promise<{ ok: true; created: number; existing: number } | { ok: false; error: string }>
  backupUndoBlobs?(): Promise<{ deleted: number }>
  backupUndoSave?(json: string): Promise<void>
  backupUndoLoad?(): Promise<string | null>
  backupUndoClear?(): Promise<void>
  /** Automatic copies of the settings (Desktop only); restoring is confirmed in a native dialog */
  configBackupsList?(): Promise<ConfigBackupInfo[]>
  configBackupRestore?(filename: string): Promise<{ ok: boolean; error?: string }>
  /** Runs JavaScript in the QuickJS sandbox without file access (the calculate tool) */
  calculate?(code: string): Promise<{ result?: string; error?: string }>
  /** Runs a skill's script in the same sandbox, its arguments (JSON text) as the global `input` */
  runSkillScript?(code: string, inputJson: string): Promise<{ result?: string; error?: string }>
  /** Runs a system script of a skill on this computer, after the user's say-so in a native dialog (see skill-system-script.ts) */
  runSystemScript?(run: {
    copilot?: string
    skill: string
    script: string
    runtime: 'node' | 'python' | 'shell' | 'powershell'
    code: string
    argv: string[]
    stdin: string
    workdir: 'temp' | 'folder'
  }): Promise<{ result?: string; error?: string }>
  /** Whether the user allowed this exact system script to run without asking */
  isSkillScriptAllowed?(runtime: string, code: string): Promise<boolean>
  /** Takes back that allowance */
  forgetSkillScript?(runtime: string, code: string): Promise<boolean>

  // window controls
  minimize(): Promise<void>

  maximize(): Promise<void>

  unmaximize(): Promise<void>

  closeWindow(): Promise<void>

  isMaximized(): Promise<boolean>

  onMaximizedChange(callback: (isMaximized: boolean) => void): () => void
}

export interface Exporter {
  exportBlob: (filename: string, blob: Blob, encoding?: 'utf8' | 'ascii' | 'utf16') => Promise<void>
  exportTextFile: (filename: string, content: string) => Promise<void>
  exportImageFile: (basename: string, base64: string) => Promise<void>
  exportByUrl: (filename: string, url: string) => Promise<void>
  exportStreamingJson: (filename: string, dataCallback: () => AsyncGenerator<string, void, unknown>) => Promise<void>
}
