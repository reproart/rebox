import { app, type BrowserWindow, ipcMain, safeStorage } from 'electron'
import type { TelegramReply } from '../../shared/telegram'
import { getSettings, store } from '../store-node'
import { isInstalled, transcribe } from '../voice'
import { getLogger } from '../util'
import { TelegramApi } from './api'
import { decodeOggOpus } from './voice-message'
import { type Deps, type PersistedTelegram, randomPairingCode, TelegramConnector } from './connector'

const log = getLogger('telegram')

// The bot token is a password for the bot: it is kept encrypted with the system's keychain when
// there is one (safeStorage), and the rest of the connector's state next to it in the config.
interface StoredTelegram {
  persisted: PersistedTelegram
  /** base64 of the encrypted token */
  tokenEnc?: string
  /** only where the system has no keychain to encrypt with */
  tokenPlain?: string
}

const STORE_KEY = 'telegram' as never

function readStored(): StoredTelegram {
  return (store.get(STORE_KEY) as StoredTelegram | undefined) ?? { persisted: {} }
}

/** Whether messages may come at any time (see background.ts) */
export const telegramWanted = () => readStored().persisted?.enabled === true

function loadState(): { persisted: PersistedTelegram; token?: string } {
  const stored = readStored()
  let token = stored.tokenPlain
  if (stored.tokenEnc) {
    try {
      token = safeStorage.decryptString(Buffer.from(stored.tokenEnc, 'base64'))
    } catch (err) {
      log.error('telegram: the saved token cannot be decrypted; connect again', err)
    }
  }
  return { persisted: stored.persisted ?? {}, token }
}

function saveState(persisted: PersistedTelegram, token: string | null | undefined) {
  const next: StoredTelegram = { persisted }
  if (token) {
    if (safeStorage.isEncryptionAvailable()) next.tokenEnc = safeStorage.encryptString(token).toString('base64')
    else next.tokenPlain = token
  }
  store.set(STORE_KEY, next as never)
}

/**
 * Starts the Telegram connector and its IPC. `getWindow` is the chat window: messages from Telegram
 * go there, and wait while there is none (see TelegramConnector).
 */
export function initTelegram(getWindow: () => BrowserWindow | null) {
  const send = (channel: string, payload: unknown) => {
    const win = getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }

  const deps: Deps = {
    createApi: (token) => new TelegramApi(token),
    load: loadState,
    save: saveState,
    deliver: (incoming) => {
      const win = getWindow()
      if (!win || win.isDestroyed()) return false
      win.webContents.send('telegram:incoming', incoming)
      return true
    },
    onStatus: (status) => send('telegram:status-changed', status),
    networkAllowed: () => getSettings().backgroundNetwork !== false,
    transcribeVoice: async (audio) => {
      // the same model and language as the voice input of the window (Settings → Voice input)
      const voice = getSettings().voice
      const model = voice?.model ?? 'base'
      if (!(await isInstalled(model))) {
        return {
          ok: false,
          error: 'Voice messages need the speech model. Install it in Rebox: Settings → Voice input.',
        }
      }
      let samples: Float32Array
      try {
        samples = await decodeOggOpus(new Uint8Array(audio))
      } catch (err) {
        log.warn('telegram: a voice message could not be decoded', err)
        return { ok: false, error: 'Could not read this voice message.' }
      }
      const result = await transcribe(samples, model, voice?.language ?? '')
      return result.ok ? { ok: true, text: result.text } : { ok: false, error: result.error }
    },
    log: (message, err) => log.warn(message, err),
    now: () => Date.now(),
    randomCode: randomPairingCode,
    sleep: (ms, signal) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms)
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer)
            reject(new Error('aborted'))
          },
          { once: true }
        )
      }),
  }
  const connector = new TelegramConnector(deps)

  ipcMain.handle('telegram:status', () => connector.status())
  ipcMain.handle('telegram:connect', async (_e, input: { token: string; sessionId: string; sessionName?: string }) => {
    try {
      return { ok: true as const, status: await connector.connect(input) }
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('telegram:disconnect', () => {
    connector.disconnect()
    return connector.status()
  })
  ipcMain.handle('telegram:unpair', () => {
    connector.unpair()
    return connector.status()
  })
  ipcMain.handle(
    'telegram:options',
    (_e, options: { sessionId?: string; sessionName?: string; restrictedTools?: boolean; mirrorAll?: boolean }) => {
      connector.setOptions(options)
      return connector.status()
    }
  )
  ipcMain.handle('telegram:ready', () => {
    connector.windowReady()
    return connector.status()
  })
  ipcMain.handle('telegram:reply', async (_e, reply: TelegramReply) => connector.reply(reply))
  ipcMain.handle('telegram:notify', async (_e, text: unknown) => {
    if (typeof text !== 'string' || !text.trim()) return false
    return connector.notify(text.slice(0, 20_000))
  })
  ipcMain.handle('telegram:busy', (_e, sessionId: string, busy: boolean) => {
    connector.setBusy(sessionId, busy)
  })

  app.on('before-quit', () => connector.stop())
  connector.start()
  return connector
}
