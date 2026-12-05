import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { isPathGranted } from '../granted-paths'
import { getBlobsDir } from '../store-node'
import { getLogger } from '../util'
import { BackupWriter, extractBlobs, inspectArchive, isSafeBlobName, listBlobs } from './archive'

const log = getLogger('backup')

/**
 * IPC for backups in the archive format (see archive.ts). The page owns the key-value storage and
 * hands data.json to this process piece by piece; attachments never pass through the page, they go
 * between the blob folder and the archive here. Reading an archive needs a path the user chose
 * (granted-paths.ts); the file to write is chosen in a native save dialog.
 */

const writers = new Map<string, { writer: BackupWriter; includeBlobs: boolean }>()

const undoDir = () => path.join(app.getPath('userData'), 'import-undo')
const undoFile = () => path.join(undoDir(), 'undo.json')
const createdBlobsFile = () => path.join(undoDir(), 'created-blobs.json')

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

function defaultName(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `rebox-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.zip`
}

export function registerBackupHandlers() {
  ipcMain.handle('backup:blobs-info', async () => {
    const blobs = await listBlobs(getBlobsDir())
    return { count: blobs.length, bytes: blobs.reduce((sum, b) => sum + b.size, 0) }
  })

  ipcMain.handle('backup:export-start', async (_event, opts: { includeBlobs?: boolean }) => {
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = {
      defaultPath: path.join(app.getPath('documents'), defaultName()),
      filters: [{ name: 'Rebox backup', extensions: ['zip'] }],
    }
    const picked = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return { cancelled: true as const }
    const file = picked.filePath.toLowerCase().endsWith('.zip') ? picked.filePath : `${picked.filePath}.zip`
    const token = randomUUID()
    try {
      writers.set(token, { writer: new BackupWriter(file), includeBlobs: opts?.includeBlobs !== false })
    } catch (e) {
      return { error: message(e) }
    }
    return { token }
  })

  ipcMain.handle('backup:export-chunk', async (_event, token: string, text: string) => {
    const entry = writers.get(token)
    if (!entry || typeof text !== 'string') throw new Error('No export in progress')
    try {
      await entry.writer.writeData(text)
    } catch (e) {
      writers.delete(token)
      await entry.writer.abort().catch(() => {})
      throw e
    }
  })

  ipcMain.handle(
    'backup:export-finish',
    async (
      _event,
      token: string,
      args: {
        items: string[]
        counts: { chats: number; settings: boolean; copilots: boolean }
        skipped: { key: string; reason: string }[]
      }
    ) => {
      const entry = writers.get(token)
      if (!entry) throw new Error('No export in progress')
      writers.delete(token)
      try {
        return await entry.writer.finish({
          blobsDir: entry.includeBlobs ? getBlobsDir() : null,
          appVersion: app.getVersion(),
          items: Array.isArray(args?.items) ? args.items.map(String) : [],
          counts: args.counts,
          skipped: Array.isArray(args?.skipped) ? args.skipped : [],
        })
      } catch (e) {
        await entry.writer.abort().catch(() => {})
        throw e
      }
    }
  )

  ipcMain.handle('backup:export-abort', async (_event, token: string) => {
    const entry = writers.get(token)
    writers.delete(token)
    await entry?.writer.abort().catch(() => {})
  })

  ipcMain.handle('backup:inspect', async (_event, file: string) => {
    if (!isPathGranted(file)) return { ok: false as const, error: 'This file was not chosen in a file dialog' }
    try {
      const { manifest, data } = await inspectArchive(file)
      return { ok: true as const, manifest, data }
    } catch (e) {
      log.warn('inspect failed', e)
      return { ok: false as const, error: message(e) }
    }
  })

  ipcMain.handle('backup:import-blobs', async (_event, file: string) => {
    if (!isPathGranted(file)) return { ok: false as const, error: 'This file was not chosen in a file dialog' }
    try {
      const result = await extractBlobs(file, getBlobsDir())
      // remembered here, not taken from the page: an undo deletes exactly these files
      await fs.promises.mkdir(undoDir(), { recursive: true })
      await fs.promises.writeFile(createdBlobsFile(), JSON.stringify(result.created))
      return { ok: true as const, created: result.created.length, existing: result.existing.length }
    } catch (e) {
      log.error('import-blobs failed', e)
      return { ok: false as const, error: message(e) }
    }
  })

  /** Deletes the attachments the last import added. */
  ipcMain.handle('backup:undo-blobs', async () => {
    let names: unknown
    try {
      names = JSON.parse(await fs.promises.readFile(createdBlobsFile(), 'utf8'))
    } catch {
      return { deleted: 0 }
    }
    let deleted = 0
    for (const name of Array.isArray(names) ? names : []) {
      if (typeof name === 'string' && isSafeBlobName(name)) {
        await fs.promises.rm(path.join(getBlobsDir(), name), { force: true })
        deleted++
      }
    }
    await fs.promises.rm(createdBlobsFile(), { force: true })
    return { deleted }
  })

  ipcMain.handle('backup:undo-save', async (_event, json: string) => {
    if (typeof json !== 'string') throw new Error('Invalid undo data')
    await fs.promises.mkdir(undoDir(), { recursive: true })
    const tmp = `${undoFile()}.partial`
    await fs.promises.writeFile(tmp, json, { mode: 0o600 })
    await fs.promises.rename(tmp, undoFile())
  })

  ipcMain.handle('backup:undo-load', async () => {
    try {
      return await fs.promises.readFile(undoFile(), 'utf8')
    } catch {
      return null
    }
  })

  ipcMain.handle('backup:undo-clear', async () => {
    await fs.promises.rm(undoFile(), { force: true })
    await fs.promises.rm(createdBlobsFile(), { force: true })
  })
}
