import type { Settings } from '@shared/types'
import platform from '@/platform'
import { settingsStore } from '@/stores/settingsStore'
import { DOCS_SERVER_ID } from '../../../shared/mcp-docs'
import { FILES_SERVER_ID, rememberFolder } from '../../../shared/mcp-files'
import { DEFAULT_FILE_ACCESS, getBuiltinServerConfig } from './builtin'
import { mcpController } from './controller'

type FileAccess = NonNullable<Settings['mcp']['fileAccess']>

/** Restarts the Files server with the current folders, or stops it when it is off. */
export async function syncFilesServer() {
  const { mcp } = settingsStore.getState()
  if (!mcp.enabledBuiltinServers.includes(FILES_SERVER_ID)) {
    await mcpController.stopServer(FILES_SERVER_ID)
    return
  }
  const config = getBuiltinServerConfig(FILES_SERVER_ID, mcp)
  if (config) await mcpController.updateServer(config)
  await syncDocsServer()
}

/** The Docs server reads the Files folders: restart it when they change, stop it when none are left. */
async function syncDocsServer() {
  const { mcp } = settingsStore.getState()
  if (!mcp.enabledBuiltinServers.includes(DOCS_SERVER_ID)) return
  if (!mcp.fileAccess?.folders.length) {
    await mcpController.stopServer(DOCS_SERVER_ID)
    return
  }
  const config = getBuiltinServerConfig(DOCS_SERVER_ID, mcp)
  if (config) await mcpController.updateServer(config)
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
    const enabled = draft.mcp.enabledBuiltinServers
    const index = enabled.indexOf(FILES_SERVER_ID)
    // sharing a folder turns Files on; removing the last one turns it off
    if (draft.mcp.fileAccess.folders.length > 0 && index === -1) enabled.push(FILES_SERVER_ID)
    if (draft.mcp.fileAccess.folders.length === 0 && index !== -1) enabled.splice(index, 1)
    // Docs reads the same folders: without any it has nothing to offer
    const docs = enabled.indexOf(DOCS_SERVER_ID)
    if (draft.mcp.fileAccess.folders.length === 0 && docs !== -1) enabled.splice(docs, 1)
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
