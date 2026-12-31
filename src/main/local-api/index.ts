import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { app, type BrowserWindow, ipcMain } from 'electron'
import {
  type BridgeRequest,
  type BridgeResponse,
  LOCAL_API_DEFAULT_PORT,
  type LocalApiFailure,
  type LocalApiOp,
  type LocalApiSettings,
  type LocalApiStatus,
} from '../../shared/local-api'
import { store } from '../store-node'
import { getLogger } from '../util'
import { failure } from './router'
import { type BridgeResult, createLocalApiServer } from './server'
import { LOCAL_API_DOCS_URL } from '../../shared/brand'

const log = getLogger('local-api')
const STORE_KEY = 'localApi' as never
const DISCOVERY_FILE = 'local-api.json'

interface Stored {
  enabled?: boolean
  port?: number
  token?: string
  debug?: boolean
}

const newToken = () => crypto.randomBytes(24).toString('base64url')

function validPort(port: unknown): port is number {
  return typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535
}

/** The settings as they are now: what was saved, with the environment on top for development */
function readSettings(): { settings: LocalApiSettings; forced: boolean } {
  const saved = (store.get(STORE_KEY) as Stored | undefined) ?? {}
  const envPort = Number(process.env.REBOX_API_PORT)
  const forced = process.env.REBOX_API === '1' || process.env.REBOX_API_DEBUG === '1'
  return {
    forced,
    settings: {
      enabled: process.env.REBOX_API === '1' ? true : saved.enabled === true,
      port: validPort(envPort) ? envPort : validPort(saved.port) ? saved.port : LOCAL_API_DEFAULT_PORT,
      token: typeof saved.token === 'string' && saved.token.length >= 20 ? saved.token : '',
      debug: process.env.REBOX_API_DEBUG === '1' ? true : saved.debug === true,
    },
  }
}

/** Whether programs may call in at any time (see background.ts) */
export const localApiWanted = () => readSettings().settings.enabled

function saveSettings(change: Partial<Stored>) {
  const saved = (store.get(STORE_KEY) as Stored | undefined) ?? {}
  store.set(STORE_KEY, { ...saved, ...change } as never)
}

/** The first time the API is wanted, it gets its token */
function ensureToken(): string {
  const { settings } = readSettings()
  if (settings.token) return settings.token
  const token = newToken()
  saveSettings({ token })
  return token
}

/**
 * The local API (see shared/local-api.ts): the server, its settings and the way to the window. The window runs chats and
 * keeps notes, so a request is sent to it and its answer comes back by IPC; with no window, the answer is "503".
 */
export function initLocalApi(getWindow: () => BrowserWindow | null) {
  const pending = new Map<string, { resolve: (r: BridgeResult) => void; timer: ReturnType<typeof setTimeout> }>()
  let running: ReturnType<typeof createLocalApiServer> | null = null
  let error: string | undefined
  const discoveryPath = () => path.join(app.getPath('userData'), DISCOVERY_FILE)

  const bridge = (op: LocalApiOp, params: Record<string, unknown>, timeoutMs: number): Promise<BridgeResult> => {
    const win = getWindow()
    if (!win || win.isDestroyed()) {
      return Promise.resolve({
        ok: false,
        error: failure(
          503,
          'no_window',
          'The Rebox window is not open: the chats live there. Open Rebox and try again.'
        ),
      })
    }
    const id = crypto.randomUUID()
    return new Promise<BridgeResult>((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        resolve({ ok: false, error: failure(504, 'timeout', 'Rebox did not answer in time.') })
      }, timeoutMs)
      pending.set(id, { resolve, timer })
      const request: BridgeRequest = { id, op, params }
      win.webContents.send('local-api:request', request)
    })
  }

  ipcMain.handle('local-api:respond', (_e, response: BridgeResponse) => {
    const entry = response && typeof response.id === 'string' ? pending.get(response.id) : undefined
    if (!entry) return false
    clearTimeout(entry.timer)
    pending.delete(response.id)
    entry.resolve(
      response.ok
        ? { ok: true, result: response.result }
        : {
            ok: false,
            error: (response.error as LocalApiFailure) ?? failure(500, 'internal_error', 'The request failed.'),
          }
    )
    return true
  })

  const writeDiscovery = (settings: LocalApiSettings) => {
    const file = discoveryPath()
    const body = JSON.stringify(
      {
        url: `http://127.0.0.1:${settings.port}`,
        port: settings.port,
        token: settings.token,
        pid: process.pid,
        docs: LOCAL_API_DOCS_URL,
      },
      null,
      2
    )
    fs.writeFileSync(file, body, { mode: 0o600 })
    try {
      fs.chmodSync(file, 0o600)
    } catch {
      /* not every file system has modes */
    }
  }
  const removeDiscovery = () => fs.rmSync(discoveryPath(), { force: true })

  const status = (): LocalApiStatus => {
    const { settings, forced } = readSettings()
    return {
      enabled: settings.enabled,
      running: running?.listening === true,
      port: settings.port,
      token: settings.token,
      debug: settings.debug,
      ...(error ? { error } : {}),
      ...(running?.listening ? { discoveryFile: discoveryPath() } : {}),
      ...(forced ? { forcedByEnvironment: true } : {}),
    }
  }
  const publish = () => {
    const win = getWindow()
    if (win && !win.isDestroyed()) win.webContents.send('local-api:status-changed', status())
  }

  async function stop() {
    const server = running
    running = null
    removeDiscovery()
    await server?.close()
  }

  async function sync() {
    await stop()
    error = undefined
    const { settings } = readSettings()
    if (settings.enabled) {
      const token = ensureToken()
      const current = { ...settings, token }
      const server = createLocalApiServer({
        getSettings: () => readSettings().settings,
        bridge,
        now: () => Date.now(),
        log: (message, err) => log.warn(message, err),
      })
      try {
        await server.listen(current.port)
        running = server
        writeDiscovery(current)
        log.info(`local API listens on 127.0.0.1:${current.port}`)
      } catch (err) {
        error =
          (err as NodeJS.ErrnoException).code === 'EADDRINUSE'
            ? `Port ${current.port} is in use. Choose another one.`
            : err instanceof Error
              ? err.message
              : String(err)
        log.warn('local API could not start', err)
      }
    }
    publish()
  }

  ipcMain.handle('local-api:status', () => status())
  ipcMain.handle('local-api:update', async (_e, change: { enabled?: boolean; port?: number; debug?: boolean }) => {
    const next: Stored = {}
    if (typeof change?.enabled === 'boolean') next.enabled = change.enabled
    if (change?.port !== undefined && validPort(change.port)) next.port = change.port
    if (typeof change?.debug === 'boolean') next.debug = change.debug
    saveSettings(next)
    // the token is made when the API is first wanted
    if (next.enabled) ensureToken()
    await sync()
    return status()
  })
  ipcMain.handle('local-api:rotate', async () => {
    saveSettings({ token: newToken() })
    await sync()
    return status()
  })

  app.on('before-quit', () => removeDiscovery())
  void sync()
  return { stop }
}
