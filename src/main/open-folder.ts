import path from 'node:path'
import { ipcMain, shell } from 'electron'
import { type OpenFolderResult, vscodeFolderUrl } from '../shared/open-folder'
import { getSettings } from './store-node'

/** The folders the user shared with the model: the only ones the page may ask to open */
export function sharedFolders(): string[] {
  return getSettings().mcp?.fileAccess?.folders ?? []
}

export function isSharedFolder(folder: unknown, shared: string[] = sharedFolders()): folder is string {
  if (typeof folder !== 'string' || !folder || !path.isAbsolute(folder)) return false
  const key = path.resolve(folder)
  return shared.some((f) => path.resolve(f) === key)
}

export function registerOpenFolderHandlers() {
  ipcMain.handle('folder:open-in-vscode', async (_e, folder: unknown): Promise<OpenFolderResult> => {
    if (!isSharedFolder(folder)) return { ok: false, error: 'That folder is not shared with the model.' }
    try {
      await shell.openExternal(vscodeFolderUrl(folder))
      return { ok: true }
    } catch {
      return { ok: false, error: 'Visual Studio Code did not open. Check that it is installed.' }
    }
  })
  ipcMain.handle('folder:show', async (_e, folder: unknown): Promise<OpenFolderResult> => {
    if (!isSharedFolder(folder)) return { ok: false, error: 'That folder is not shared with the model.' }
    const error = await shell.openPath(path.resolve(folder))
    return error ? { ok: false, error } : { ok: true }
  })
}
