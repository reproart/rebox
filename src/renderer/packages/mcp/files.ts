import type { Settings } from '@shared/types'
import platform from '@/platform'
import { settingsStore } from '@/stores/settingsStore'
import { DOCS_SERVER_ID } from '../../../shared/mcp-docs'
import { FILES_SERVER_ID, rememberFolder } from '../../../shared/mcp-files'
import { DEFAULT_FILE_ACCESS, getBuiltinServerConfig } from './builtin'
import { mcpController } from './controller'

type FileAccess = NonNullable<Settings['mcp']['fileAccess']>

/** Brings the servers that read the shared folders, Files and Docs, to what the settings say */
export async function syncFilesServer() {
  await Promise.all([FILES_SERVER_ID, DOCS_SERVER_ID].map(syncFolderServer))
}

function syncFolderServer(id: string): Promise<void> {
  const { mcp } = settingsStore.getState()
  const on = mcp.enabledBuiltinServers.includes(id) && (id === FILES_SERVER_ID || !!mcp.fileAccess?.folders.length)
  const config = on ? getBuiltinServerConfig(id, mcp) : null
  return config ? mcpController.updateServer(config) : mcpController.stopServer(id)
}

/** Files on or off in the settings; Docs reads the same folders, so it goes with them and comes back with them */
function switchFiles(mcp: Settings['mcp'], on: boolean) {
  const has = (id: string) => mcp.enabledBuiltinServers.includes(id)
  if (on === has(FILES_SERVER_ID) && (on || !has(DOCS_SERVER_ID))) return
  if (on) {
    mcp.enabledBuiltinServers.push(FILES_SERVER_ID)
    if (mcp.docsWithFolders && !has(DOCS_SERVER_ID)) mcp.enabledBuiltinServers.push(DOCS_SERVER_ID)
    mcp.docsWithFolders = undefined
  } else {
    mcp.docsWithFolders = has(DOCS_SERVER_ID) || undefined
    mcp.enabledBuiltinServers = mcp.enabledBuiltinServers.filter(
      (id) => id !== FILES_SERVER_ID && id !== DOCS_SERVER_ID
    )
  }
}

/** One switch for all the shared folders; which ones they are is kept */
export function setFoldersOn(on: boolean) {
  settingsStore.getState().setSettings((draft) => switchFiles(draft.mcp, on))
  void syncFilesServer()
}

function updateFileAccess(update: (access: FileAccess) => void) {
  settingsStore.getState().setSettings((draft) => {
    draft.mcp.fileAccess ??= { ...DEFAULT_FILE_ACCESS, folders: [] }
    const before = [...draft.mcp.fileAccess.folders]
    update(draft.mcp.fileAccess)
    const now = draft.mcp.fileAccess.folders
    // a folder taken off is remembered, a folder put back is no longer "recent"
    for (const gone of before.filter((f) => !now.includes(f))) {
      draft.mcp.recentFolders = rememberFolder(draft.mcp.recentFolders, gone)
    }
    if (draft.mcp.recentFolders) draft.mcp.recentFolders = draft.mcp.recentFolders.filter((f) => !now.includes(f))
    // sharing a folder turns Files on; removing the last one turns it off
    switchFiles(draft.mcp, now.length > 0)
  })
  void syncFilesServer()
}

/** Asks for a folder with the system dialog and shares it. Resolves false when cancelled. */
export async function addSharedFolder(): Promise<boolean> {
  const result = await platform.openDirectoryDialog?.()
  const folder = result && !result.canceled ? result.path : undefined
  if (!folder) return false
  updateFileAccess((access) => {
    if (!access.folders.includes(folder)) access.folders.push(folder)
  })
  return true
}

/** Shares a folder that is already known (one of the recent ones), without the system dialog */
export function shareFolder(folder: string) {
  updateFileAccess((access) => {
    if (!access.folders.includes(folder)) access.folders.push(folder)
  })
}

/** Shares this folder alone: the others go to the recent ones */
export function onlySharedFolder(folder: string) {
  updateFileAccess((access) => {
    access.folders = [folder]
  })
}

export function removeSharedFolder(folder: string) {
  updateFileAccess((access) => {
    access.folders = access.folders.filter((f) => f !== folder)
  })
}

export function setFilesAllowWrite(allowWrite: boolean) {
  updateFileAccess((access) => {
    access.allowWrite = allowWrite
  })
}
