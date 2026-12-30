import { randomUUID } from 'node:crypto'
import { app, type BrowserWindow, ipcMain, Notification, safeStorage } from 'electron'
import mqtt, { type MqttClient } from 'mqtt'
import {
  brokerUrlError,
  cleanMqttSettings,
  cleanReactions,
  type IncomingEvent,
  type MqttSettings,
  type MqttStatus,
  makeReaction,
  PAYLOAD_MAX_BYTES,
  REACTION_MODEL_TIMEOUT_MS,
  REACTIONS_MAX,
  type Reaction,
  type ReactionInput,
  type ReactionRun,
  reactionInputError,
} from '../../shared/reactions'
import { getSettings, store } from '../store-node'
import { getLogger } from '../util'
import { type ModelRequest, type ModelResult, ReactionEngine } from './engine'
import { MqttTools } from './mqtt-tools'
import { runReactionScript } from './sandbox'

const log = getLogger('reactions')

/**
 * Reactions in the main process (see shared/reactions.ts): the list, their state, the MQTT connection, the sandbox
 * and the deliveries live here; only the model's answer comes from the window (`reactions:run-model` there and
 * `reactions:model-done` back), because chats run in the window. Like scheduled tasks, nothing happens while Rebox is
 * closed, and events are not kept for later.
 */

interface Stored {
  reactions: Reaction[]
  /** the scripts' state per reaction */
  state: Record<string, Record<string, unknown>>
  mqtt: MqttSettings
  /** base64 of the encrypted broker password (or plain, where the system has no keychain) */
  passwordEnc?: string
  passwordPlain?: string
}

const STORE_KEY = 'reactions' as never

function read(): Stored {
  const raw = (store.get(STORE_KEY) as Partial<Stored> | undefined) ?? {}
  return {
    reactions: cleanReactions(raw.reactions),
    state: raw.state && typeof raw.state === 'object' ? raw.state : {},
    mqtt: cleanMqttSettings(raw.mqtt),
    ...(raw.passwordEnc ? { passwordEnc: raw.passwordEnc } : {}),
    ...(raw.passwordPlain ? { passwordPlain: raw.passwordPlain } : {}),
  }
}

function password(stored: Stored): string | undefined {
  if (stored.passwordEnc) {
    try {
      return safeStorage.decryptString(Buffer.from(stored.passwordEnc, 'base64'))
    } catch (err) {
      log.error('reactions: the saved broker password cannot be decrypted; enter it again', err)
      return undefined
    }
  }
  return stored.passwordPlain
}

/** The text of a message, or why it is not read */
export function decodePayload(payload: Buffer): string | { skip: string } {
  if (payload.length > PAYLOAD_MAX_BYTES) return { skip: 'larger than 64 KB' }
  const text = payload.toString('utf8')
  if (text.includes('\u0000') || text.includes('\ufffd')) return { skip: 'not text' }
  return text.trim()
}

export function initReactions(deps: {
  getWindow: () => BrowserWindow | null
  notifyTelegram: (text: string) => Promise<boolean>
}) {
  const stored = read()
  let client: MqttClient | null = null
  let status: MqttStatus = { state: 'off', subscribed: [] }
  let subscribed = new Set<string>()
  const pending = new Map<string, (result: ModelResult) => void>()
  let saveTimer: ReturnType<typeof setTimeout> | undefined

  const send = (channel: string, payload: unknown) => {
    const win = deps.getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }
  // runs and state change with every event: written to disk at most every few seconds
  const persist = (now = false) => {
    if (saveTimer) clearTimeout(saveTimer)
    const write = () => {
      saveTimer = undefined
      store.set(STORE_KEY, stored as never)
    }
    if (now) write()
    else saveTimer = setTimeout(write, 3_000)
  }
  const changed = () => send('reactions:changed', publicList())
  const publicList = () => stored.reactions
  const setStatus = (next: MqttStatus) => {
    status = { ...next, canPublish: stored.mqtt.publishAllowed.length + stored.mqtt.publishConfirm.length > 0 }
    send('reactions:status-changed', status)
  }
  const rawPublish = (topic: string, payload: string, retain: boolean) =>
    new Promise<void>((resolve, reject) => {
      if (!client?.connected) return reject(new Error('not connected to the broker'))
      client.publish(topic, payload, { qos: 0, retain }, (err) => (err ? reject(err) : resolve()))
    })
  const tools = new MqttTools({
    connected: () => client?.connected === true,
    settings: () => stored.mqtt,
    publish: rawPublish,
    subscribedFilters: () => [...subscribed],
    subscribe: (filter) =>
      new Promise<void>((resolve, reject) => {
        if (!client?.connected) return reject(new Error('not connected to the broker'))
        client.subscribe(filter, { qos: 0 }, (err) => (err ? reject(err) : resolve()))
      }),
    unsubscribe: (filter) =>
      new Promise<void>((resolve) => {
        if (!client?.connected) return resolve()
        client.unsubscribe(filter, () => resolve())
      }),
    onLog: (entries) => send('reactions:published', entries),
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  })

  const engine = new ReactionEngine({
    reactions: () => stored.reactions,
    publishAllowedTopics: () => stored.mqtt.publishAllowed,
    runScript: runReactionScript,
    loadState: (id) => stored.state[id] ?? {},
    saveState: (id, s) => {
      stored.state[id] = s
      persist()
    },
    publish: async (p, from) => {
      try {
        await rawPublish(p.topic, p.payload, p.retain === true)
        tools.record({ source: 'reaction', from, topic: p.topic, payload: p.payload, ok: true })
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err)
        tools.record({ source: 'reaction', from, topic: p.topic, payload: p.payload, ok: false, error })
        throw err
      }
    },
    notifyTelegram: deps.notifyTelegram,
    notifyDesktop: (title, body) => {
      try {
        if (Notification.isSupported()) new Notification({ title, body, silent: true }).show()
      } catch {
        /* notifications are not available */
      }
    },
    runModel: (req) => runModel(req),
    saveRun: (id, run: ReactionRun) => {
      stored.reactions = stored.reactions.map((r) => (r.id === id ? { ...r, lastRun: run } : r))
      persist()
      changed()
    },
    now: () => Date.now(),
    log: (message, err) => log.warn(message, err),
  })

  function runModel(req: ModelRequest): Promise<ModelResult> {
    const win = deps.getWindow()
    if (!win || win.isDestroyed()) return Promise.resolve({ ok: false, error: 'the window is closed' })
    const runId = randomUUID()
    return new Promise<ModelResult>((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(runId)
        resolve({ ok: false, error: 'the model took too long' })
      }, REACTION_MODEL_TIMEOUT_MS + 30_000)
      pending.set(runId, (result) => {
        clearTimeout(timer)
        pending.delete(runId)
        resolve(result)
      })
      win.webContents.send('reactions:run-model', { runId, ...req })
    })
  }

  // ── MQTT ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  const wantedTopics = () => [...new Set(stored.reactions.filter((r) => r.enabled).map((r) => r.topic))]

  function syncSubscriptions() {
    if (!client?.connected) return
    const want = new Set(wantedTopics())
    const drop = [...subscribed].filter((t) => !want.has(t))
    const add = [...want].filter((t) => !subscribed.has(t))
    if (drop.length) client.unsubscribe(drop)
    if (add.length) {
      client.subscribe(add, { qos: 0 }, (err) => {
        if (err) log.warn('reactions: subscribe failed', err)
      })
    }
    subscribed = want
    setStatus({ ...status, subscribed: [...want] })
  }

  function disconnect() {
    if (client) {
      client.removeAllListeners()
      client.end(true)
      client = null
    }
    subscribed = new Set()
  }

  function connect() {
    disconnect()
    const m = stored.mqtt
    if (!m.enabled || !m.url) return setStatus({ state: 'off', subscribed: [] })
    const bad = brokerUrlError(m.url)
    if (bad) return setStatus({ state: 'error', error: bad, subscribed: [] })
    if (getSettings().backgroundNetwork === false) {
      return setStatus({ state: 'error', error: 'Background network is off in Settings.', subscribed: [] })
    }
    setStatus({ state: 'connecting', subscribed: [] })
    const c = mqtt.connect(m.url, {
      ...(m.username ? { username: m.username } : {}),
      ...(password(stored) ? { password: password(stored) } : {}),
      clientId: `rebox-${randomUUID().slice(0, 8)}`,
      reconnectPeriod: 10_000,
      connectTimeout: 15_000,
      clean: true,
    })
    client = c
    c.on('connect', () => {
      subscribed = new Set()
      setStatus({ state: 'connected', subscribed: [] })
      syncSubscriptions()
    })
    c.on('reconnect', () => setStatus({ ...status, state: 'connecting' }))
    c.on('error', (err) => setStatus({ state: 'error', error: err.message, subscribed: [] }))
    c.on('close', () => {
      if (status.state === 'connected') setStatus({ state: 'connecting', subscribed: [] })
    })
    c.on('message', (topic, payload, packet) => {
      const text = decodePayload(payload)
      if (typeof text !== 'string') return
      const event: IncomingEvent = {
        source: 'mqtt',
        topic,
        payload: text,
        retained: packet.retain === true,
        at: Date.now(),
      }
      tools.onMessage({ topic, payload: text, at: event.at, retained: event.retained })
      // a topic subscribed to only for a moment, for mqtt_read: not an event for the reactions
      if (!tools.isTemporary(topic)) engine.onEvent(event)
    })
  }

  // ── IPC ───────────────────────────────────────────────────────────────────────────────────────────────────────────

  const save = (reactions: Reaction[]) => {
    stored.reactions = reactions
    // the state of a reaction that is gone goes with it
    for (const id of Object.keys(stored.state)) if (!reactions.some((r) => r.id === id)) delete stored.state[id]
    persist(true)
    syncSubscriptions()
    changed()
  }

  ipcMain.handle('reactions:list', () => publicList())
  ipcMain.handle('reactions:save', (_e, input: ReactionInput, id?: string) => {
    const error = reactionInputError(input)
    if (error) return { ok: false as const, error }
    const existing = id ? stored.reactions.find((r) => r.id === id) : undefined
    if (!existing && stored.reactions.length >= REACTIONS_MAX) {
      return { ok: false as const, error: `There are already ${REACTIONS_MAX} reactions.` }
    }
    const made = makeReaction(
      { ...input, createdBy: existing ? existing.createdBy : input.createdBy },
      existing?.id ?? randomUUID(),
      existing?.createdAt ?? Date.now()
    )
    if (!made) return { ok: false as const, error: 'The reaction could not be made.' }
    const reaction = existing ? { ...made, enabled: existing.enabled, lastRun: existing.lastRun } : made
    save(
      existing ? stored.reactions.map((r) => (r.id === existing.id ? reaction : r)) : [...stored.reactions, reaction]
    )
    return { ok: true as const, reaction }
  })
  ipcMain.handle('reactions:set-enabled', (_e, id: string, enabled: boolean) => {
    save(stored.reactions.map((r) => (r.id === id ? { ...r, enabled: enabled === true } : r)))
  })
  ipcMain.handle('reactions:delete', (_e, id: string) => {
    if (!stored.reactions.some((r) => r.id === id)) return false
    save(stored.reactions.filter((r) => r.id !== id))
    return true
  })
  ipcMain.handle('reactions:reset-state', (_e, id: string) => {
    delete stored.state[id]
    persist(true)
  })
  ipcMain.handle('reactions:state', (_e, id: string) => stored.state[id] ?? {})
  ipcMain.handle(
    'reactions:test',
    (
      _e,
      draft: Pick<ReactionInput, 'topic' | 'pre' | 'prompt' | 'post'>,
      sample: { topic: string; payload: string; answer?: string; id?: string }
    ) =>
      engine.test(draft, {
        topic: String(sample?.topic ?? draft.topic ?? ''),
        payload: String(sample?.payload ?? ''),
        ...(typeof sample?.answer === 'string' ? { answer: sample.answer } : {}),
        ...(sample?.id && stored.state[sample.id] ? { state: structuredClone(stored.state[sample.id]) } : {}),
      })
  )
  ipcMain.handle('reactions:model-done', (_e, runId: string, result: ModelResult) => {
    pending.get(runId)?.(result)
  })
  ipcMain.handle('reactions:mqtt-get', () => stored.mqtt)
  ipcMain.handle('reactions:status', () => status)
  ipcMain.handle(
    'reactions:mqtt-save',
    (
      _e,
      input: {
        url: string
        username?: string
        password?: string | null
        publishAllowed: string[]
        publishConfirm?: string[]
        enabled?: boolean
      }
    ) => {
      const next = cleanMqttSettings({ ...input, hasPassword: stored.mqtt.hasPassword })
      if (next.url) {
        const bad = brokerUrlError(next.url)
        if (bad) return { ok: false as const, error: bad }
      }
      if (input.password === null || input.password === '') {
        delete stored.passwordEnc
        delete stored.passwordPlain
        next.hasPassword = undefined
      } else if (typeof input.password === 'string') {
        delete stored.passwordEnc
        delete stored.passwordPlain
        if (safeStorage.isEncryptionAvailable())
          stored.passwordEnc = safeStorage.encryptString(input.password).toString('base64')
        else stored.passwordPlain = input.password
        next.hasPassword = true
      }
      if (input.enabled === false) next.enabled = false
      stored.mqtt = next
      persist(true)
      connect()
      return { ok: true as const, settings: stored.mqtt }
    }
  )
  // the model's own tools (see mqtt-tools.ts); the window asks the user before a publish that needs it
  ipcMain.handle('mqtt:publish', (_e, req) => tools.publish(req))
  ipcMain.handle('mqtt:read', (_e, topic: string) => tools.read(String(topic ?? '')))
  ipcMain.handle('mqtt:log', () => tools.journal())
  ipcMain.handle('reactions:reconnect', () => {
    connect()
    return status
  })

  app.on('before-quit', () => {
    persist(true)
    disconnect()
  })
  connect()
  return { engine, reconnect: connect }
}
