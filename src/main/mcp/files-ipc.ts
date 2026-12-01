import path from 'node:path'
import { app, ipcMain } from 'electron'
import { previewChange } from './files-server'
import { FilesUndo } from './files-undo'

let undo: FilesUndo | null = null

/** Saved copies for reverting the Files server's changes (userData/files-undo) */
export function getFilesUndo(): FilesUndo {
  undo ??= new FilesUndo(path.join(app.getPath('userData'), 'files-undo'))
  return undo
}

export function registerFilesHandlers() {
  ipcMain.handle('files:preview-change', (_event, folders: string[], toolName: string, args: unknown) =>
    previewChange(folders, toolName, args)
  )
  ipcMain.handle('files:undo-status', (_event, id: string) => getFilesUndo().status(id))
  ipcMain.handle('files:revert', async (_event, id: string) => {
    try {
      await getFilesUndo().revert(id)
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
}
