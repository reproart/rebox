import { BrowserWindow, dialog, ipcMain } from 'electron'
import { cancelDownload, downloadModel, getLocalEncoder, getStatus, validateModelDir } from './index'
import { createScorer } from './score'

export function registerLocalEmbeddingsHandlers() {
  // the chats' search by meaning: null when the model is not installed
  const score = createScorer()
  ipcMain.handle('local-embeddings:score', async (_event, query: unknown, texts: unknown) => {
    const encode = await getLocalEncoder()
    if (!encode || typeof query !== 'string' || !Array.isArray(texts)) return null
    return score(
      encode,
      query,
      texts.slice(0, 5000).map((t) => String(t))
    )
  })
  ipcMain.handle('local-embeddings:status', () => getStatus())
  ipcMain.handle('local-embeddings:download', async () => {
    void downloadModel() // runs in the background; the renderer polls the status
    return getStatus()
  })
  ipcMain.handle('local-embeddings:cancel', () => {
    cancelDownload()
    return getStatus()
  })
  ipcMain.handle('local-embeddings:validate', (_event, dir: string) => validateModelDir(dir))
  ipcMain.handle('local-embeddings:choose-folder', async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const result = window
      ? await dialog.showOpenDialog(window, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] })
    if (result.canceled || result.filePaths.length === 0) return { canceled: true as const }
    const dir = result.filePaths[0]
    return { canceled: false as const, dir, ...(await validateModelDir(dir)) }
  })
}
