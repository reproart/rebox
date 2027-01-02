import crypto from 'node:crypto'
import {
  TELEGRAM_DEFAULT_PROMPT,
  TELEGRAM_PROMPT_MAX,
  type TelegramIncoming,
  type TelegramReply,
  type TelegramStatus,
} from '../../shared/telegram'
import {
  TELEGRAM_DOWNLOAD_MAX_BYTES,
  type TelegramApi,
  TelegramApiError,
  type TelegramMessage,
  type TelegramUpdate,
} from './api'
import { telegramChunks } from './format'

/**
 * The Telegram connector, without Electron: polls the bot, links one Telegram account to the bot by a
 * one-time code, forwards that account's text messages to the renderer (which runs the chat), and
 * sends the answers back. Only the linked account is ever answered; everyone else gets silence once
 * the bot is linked. All outside things come in through `Deps`, so tests run without a network.
 */

export interface PersistedTelegram {
  enabled?: boolean
  botUsername?: string
  sessionId?: string
  sessionName?: string
  userId?: number
  userName?: string
  chatId?: number
  /** default true: messages from Telegram run without Shell and without changing files */
  restrictedTools?: boolean
  /** default false */
  mirrorAll?: boolean
  /** instructions for answering messages from Telegram; unset means the default text, '' means none */
  answerPrompt?: string
}

export type ApiLike = Pick<
  TelegramApi,
  'getMe' | 'getUpdates' | 'sendMessage' | 'sendChatAction' | 'getFile' | 'downloadFile'
>

/** What recognizing a voice message came to: the words, or what to tell the user */
export type VoiceTranscript = { ok: true; text: string } | { ok: false; error: string }

export interface Deps {
  createApi(token: string): ApiLike
  load(): { persisted: PersistedTelegram; token?: string }
  save(persisted: PersistedTelegram, token: string | null | undefined): void
  /** sends the message into the window; false when no window can take it */
  deliver(incoming: TelegramIncoming): boolean
  onStatus(status: TelegramStatus): void
  /** the app may not use the network on its own (Settings → General) */
  networkAllowed(): boolean
  /** speech to text for a voice message (Ogg/Opus bytes); absent where there is no recognizer */
  transcribeVoice?(audio: Buffer): Promise<VoiceTranscript>
  log(message: string, err?: unknown): void
  now(): number
  randomCode(): string
  sleep(ms: number, signal: AbortSignal): Promise<void>
}

const POLL_SECONDS = 25
const MAX_PENDING = 20
const PENDING_TTL_MS = 60 * 60 * 1000
const NOTICE_EVERY_MS = 10 * 60 * 1000
const PAIR_TRIES = 5
const PAIR_WINDOW_MS = 10 * 60 * 1000
const TYPING_EVERY_MS = 4500
const TYPING_MAX_MS = 10 * 60 * 1000

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export function randomPairingCode(): string {
  const bytes = crypto.randomBytes(8)
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')
}

const normalizeCode = (text: string) =>
  text
    .replace(/^\/start(@\w+)?\s*/i, '')
    .replace(/[\s-]/g, '')
    .toUpperCase()

const displayName = (m: TelegramMessage) =>
  [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ') || m.from?.username || String(m.from?.id)

export class TelegramConnector {
  private persisted: PersistedTelegram = {}
  private token: string | undefined
  private api: ApiLike | undefined
  private abort: AbortController | undefined
  private me: { id: number; username: string } | undefined
  private offset: number | undefined
  private code: string | undefined
  private failedPairs: number[] = []
  private pending: { incoming: TelegramIncoming; at: number }[] = []
  private rendererReady = false
  private lastNotice = Number.NEGATIVE_INFINITY
  private state: TelegramStatus['state'] = 'off'
  private error: string | undefined
  private typing: ReturnType<typeof setInterval> | undefined
  private typingSince = 0

  constructor(private deps: Deps) {
    const { persisted, token } = deps.load()
    this.persisted = persisted ?? {}
    this.token = token
  }

  // ---------- state ----------

  status(): TelegramStatus {
    const p = this.persisted
    return {
      state: this.state,
      bot: this.me,
      pairingCode: this.state !== 'off' && !p.userId ? this.code : undefined,
      user: p.userId ? { id: p.userId, name: p.userName ?? String(p.userId) } : undefined,
      sessionId: p.sessionId,
      restrictedTools: p.restrictedTools !== false,
      mirrorAll: p.mirrorAll === true,
      answerPrompt: this.answerPrompt(),
      error: this.error,
      pending: this.pending.length,
    }
  }

  private answerPrompt() {
    return this.persisted.answerPrompt ?? TELEGRAM_DEFAULT_PROMPT
  }

  private publish() {
    this.deps.onStatus(this.status())
  }

  private save() {
    this.deps.save(this.persisted, this.token ?? null)
  }

  private setState(state: TelegramStatus['state'], error?: string) {
    this.state = state
    this.error = error
    this.publish()
  }

  // ---------- life cycle ----------

  /** Starts again what was connected when the app was last closed */
  start() {
    if (!this.persisted.enabled || !this.token) return
    if (!this.deps.networkAllowed()) {
      this.setState('off', 'Background network is off in Settings → General Settings → Work and network')
      return
    }
    this.api = this.deps.createApi(this.token)
    this.code = this.persisted.userId ? undefined : this.deps.randomCode()
    this.run()
  }

  /** Links the bot behind `token` to a chat. Throws when Telegram refuses the token. */
  async connect(input: { token: string; sessionId: string; sessionName?: string }): Promise<TelegramStatus> {
    if (!this.deps.networkAllowed())
      throw new Error('Background network is off in Settings → General Settings → Work and network')
    const token = input.token.trim()
    const api = this.deps.createApi(token)
    let me: Awaited<ReturnType<ApiLike['getMe']>>
    try {
      me = await api.getMe()
    } catch (err) {
      if (err instanceof TelegramApiError && (err.code === 401 || err.code === 404)) {
        throw new Error('Telegram does not accept this token. Check it in @BotFather.')
      }
      throw new Error(err instanceof Error ? err.message : String(err))
    }
    this.stop()
    this.api = api
    this.token = token
    this.me = { id: me.id, username: me.username ?? String(me.id) }
    this.offset = undefined
    this.persisted = {
      enabled: true,
      botUsername: this.me.username,
      sessionId: input.sessionId,
      sessionName: input.sessionName,
      restrictedTools: this.persisted.restrictedTools,
      mirrorAll: this.persisted.mirrorAll,
      answerPrompt: this.persisted.answerPrompt,
    }
    this.code = this.deps.randomCode()
    this.failedPairs = []
    this.save()
    this.run()
    return this.status()
  }

  disconnect() {
    this.stop()
    this.pending = []
    this.persisted = {
      restrictedTools: this.persisted.restrictedTools,
      mirrorAll: this.persisted.mirrorAll,
      answerPrompt: this.persisted.answerPrompt,
    }
    this.token = undefined
    this.me = undefined
    this.code = undefined
    this.save()
    this.setState('off')
  }

  /** Forgets the linked Telegram account; the next one to send the new code is linked */
  unpair() {
    if (this.state === 'off') return
    this.persisted = { ...this.persisted, userId: undefined, userName: undefined, chatId: undefined }
    this.code = this.deps.randomCode()
    this.failedPairs = []
    this.save()
    this.setState(this.state === 'error' ? 'error' : 'waiting-pairing', this.error)
  }

  setOptions(options: {
    sessionId?: string
    sessionName?: string
    restrictedTools?: boolean
    mirrorAll?: boolean
    /** null: back to the default text */
    answerPrompt?: string | null
  }) {
    const p = this.persisted
    if (options.sessionId !== undefined) {
      p.sessionId = options.sessionId
      p.sessionName = options.sessionName
    }
    if (options.restrictedTools !== undefined) p.restrictedTools = options.restrictedTools
    if (options.mirrorAll !== undefined) p.mirrorAll = options.mirrorAll
    if (options.answerPrompt === null) p.answerPrompt = undefined
    else if (options.answerPrompt !== undefined)
      p.answerPrompt = options.answerPrompt.trim().slice(0, TELEGRAM_PROMPT_MAX)
    this.save()
    this.publish()
  }

  /** Stops polling (the app closes, or a new connection replaces this one) */
  stop() {
    this.abort?.abort()
    this.abort = undefined
    this.stopTyping()
  }

  private run() {
    this.abort?.abort()
    const controller = new AbortController()
    this.abort = controller
    this.setState(this.persisted.userId ? 'connected' : 'waiting-pairing')
    void this.loop(controller.signal)
  }

  private async loop(signal: AbortSignal) {
    let backoff = 1000
    while (!signal.aborted && this.api) {
      try {
        if (!this.me) {
          const me = await this.api.getMe()
          this.me = { id: me.id, username: me.username ?? String(me.id) }
          this.publish()
        }
        const updates = await this.api.getUpdates(this.offset, POLL_SECONDS, signal)
        if (this.error) this.setState(this.persisted.userId ? 'connected' : 'waiting-pairing')
        backoff = 1000
        for (const update of updates) {
          this.offset = update.update_id + 1
          try {
            await this.handleUpdate(update)
          } catch (err) {
            this.deps.log('telegram: handling an update failed', err)
          }
        }
      } catch (err) {
        if (signal.aborted) return
        if (err instanceof TelegramApiError && (err.code === 401 || err.code === 404)) {
          this.setState('error', 'Telegram no longer accepts the bot token. Connect again with a new one.')
          return
        }
        const message =
          err instanceof TelegramApiError && err.code === 409
            ? 'Another program is reading this bot at the same time. Stop it, or use another bot.'
            : err instanceof Error
              ? err.message
              : String(err)
        this.state = 'error'
        this.error = message
        this.publish()
        const wait = err instanceof TelegramApiError && err.retryAfter ? err.retryAfter * 1000 : backoff
        backoff = Math.min(backoff * 2, 30_000)
        try {
          await this.deps.sleep(wait, signal)
        } catch {
          return
        }
        // a quick probe, so that the error goes away as soon as Telegram answers again (a poll may idle for 25 s)
        try {
          const me = await this.api?.getMe()
          if (me) {
            this.me = { id: me.id, username: me.username ?? String(me.id) }
            this.setState(this.persisted.userId ? 'connected' : 'waiting-pairing')
          }
        } catch {
          /* the next poll reports it */
        }
      }
    }
  }

  // ---------- incoming ----------

  async handleUpdate(update: TelegramUpdate) {
    const m = update.message
    if (!m?.from || m.chat.type !== 'private') return
    const text = (m.text ?? '').trim()
    const p = this.persisted
    if (!p.userId) return this.tryPair(m, text)
    // once linked, nobody else is answered, not even with "no"
    if (m.from.id !== p.userId) return

    if (!text && m.voice) return this.handleVoice(m.chat.id, m.voice)
    if (!text) return this.say(m.chat.id, 'Only text and voice messages are supported for now.')
    if (text.startsWith('/')) return this.command(m.chat.id, text)
    this.accept(text)
  }

  /** A voice message: recognized here, shown back to the user so a misheard word is seen, then handled as text */
  private async handleVoice(chatId: number, voice: NonNullable<TelegramMessage['voice']>) {
    const api = this.api
    if (!api) return
    if (!this.deps.transcribeVoice) return this.say(chatId, 'Only text messages are supported for now.')
    if (voice.file_size && voice.file_size > TELEGRAM_DOWNLOAD_MAX_BYTES) {
      return this.say(chatId, 'That voice message is too large to download.')
    }
    // recognition takes a while: show that something is going on
    void api.sendChatAction(chatId, 'typing').catch(() => undefined)
    let audio: Buffer
    try {
      const file = await api.getFile(voice.file_id)
      if (!file.file_path) throw new Error('Telegram gave no path for the file')
      audio = await api.downloadFile(file.file_path)
    } catch (err) {
      this.deps.log('telegram: downloading a voice message failed', err)
      return this.say(chatId, 'Could not download the voice message from Telegram. Try sending it again.')
    }
    let result: VoiceTranscript
    try {
      result = await this.deps.transcribeVoice(audio)
    } catch (err) {
      this.deps.log('telegram: recognizing a voice message failed', err)
      return this.say(chatId, 'Could not recognize the voice message.')
    }
    if (!result.ok) return this.say(chatId, result.error)
    const text = result.text.trim()
    if (!text) return this.say(chatId, 'I could not make out any speech in that voice message.')
    await this.say(chatId, `🎤 ${text}`)
    this.accept(text)
  }

  private async tryPair(m: TelegramMessage, text: string) {
    const now = this.deps.now()
    this.failedPairs = this.failedPairs.filter((t) => now - t < PAIR_WINDOW_MS)
    if (this.failedPairs.length >= PAIR_TRIES) return // locked out for a while: silence
    if (!this.code) return
    if (normalizeCode(text) === this.code) {
      this.persisted = {
        ...this.persisted,
        userId: m.from?.id,
        userName: displayName(m),
        chatId: m.chat.id,
      }
      this.code = undefined
      this.save()
      this.setState('connected')
      await this.say(
        m.chat.id,
        `Connected to the Rebox chat "${this.persisted.sessionName || 'Untitled'}". Send a message here and the answer comes back here. /help`
      )
      return
    }
    if (/^\/start(@\w+)?$/i.test(text)) {
      await this.say(m.chat.id, 'Send the pairing code shown in Rebox: Settings → Telegram.')
      return
    }
    this.failedPairs.push(now)
    await this.say(m.chat.id, 'That is not the pairing code.')
  }

  private accept(text: string) {
    const p = this.persisted
    if (!p.sessionId) return
    const incoming: TelegramIncoming = {
      sessionId: p.sessionId,
      text,
      restricted: p.restrictedTools !== false,
      prompt: this.answerPrompt(),
    }
    if (this.rendererReady && this.deps.deliver(incoming)) return
    this.pending.push({ incoming, at: this.deps.now() })
    if (this.pending.length > MAX_PENDING) this.pending.shift()
    this.publish()
    const now = this.deps.now()
    if (p.chatId && now - this.lastNotice > NOTICE_EVERY_MS) {
      this.lastNotice = now
      void this.say(p.chatId, 'Rebox is not open on the computer. Your message waits; I answer when it opens.')
    }
  }

  private async command(chatId: number, text: string) {
    const command = text.split(/[\s@]/)[0].toLowerCase()
    if (command === '/start' || command === '/help') {
      await this.say(
        chatId,
        `This bot is linked to the Rebox chat "${this.persisted.sessionName || 'Untitled'}". Write here as you would in that chat.\n/status shows the state.${this.persisted.restrictedTools !== false ? '\nFrom here the model works without Shell and without changing files.' : ''}`
      )
    } else if (command === '/status') {
      const waiting = this.pending.length ? ` ${this.pending.length} message(s) wait for the Rebox window.` : ''
      await this.say(
        chatId,
        `Chat: "${this.persisted.sessionName || 'Untitled'}". Rebox window: ${this.rendererReady ? 'open' : 'closed'}.${waiting}`
      )
    } else {
      await this.say(chatId, 'Unknown command. /help')
    }
  }

  // ---------- the window ----------

  /** The chat window is up and listening: hand over what waited */
  windowReady() {
    this.rendererReady = true
    const now = this.deps.now()
    const waiting = this.pending.filter((p) => now - p.at < PENDING_TTL_MS)
    this.pending = []
    for (const item of waiting) {
      if (!this.deps.deliver(item.incoming)) this.pending.push(item)
    }
    this.publish()
  }

  windowGone() {
    this.rendererReady = false
    this.stopTyping()
  }

  // ---------- outgoing ----------

  /** An answer (or a failure note) from the chat: to Telegram if it belongs there */
  /** True when the answer was sent to Telegram (the renderer marks it with the tag #telegram) */
  async reply(reply: TelegramReply): Promise<boolean> {
    const p = this.persisted
    if (!this.api || !p.userId || !p.chatId || reply.sessionId !== p.sessionId) return false
    if (reply.origin === 'local' && p.mirrorAll !== true) return false
    await this.say(p.chatId, reply.text, true)
    return true
  }

  /**
   * A message of Rebox's own to the linked account, whatever chat it belongs to (the result of a scheduled task).
   * False when nothing can be sent: the bot is off, not linked yet, or not connected.
   */
  async notify(text: string): Promise<boolean> {
    const p = this.persisted
    if (!this.api || !p.userId || !p.chatId || this.state !== 'connected') return false
    await this.say(p.chatId, text, true)
    return true
  }

  setBusy(sessionId: string, busy: boolean) {
    const p = this.persisted
    if (!this.api || !p.chatId || sessionId !== p.sessionId) return
    if (!busy) return this.stopTyping()
    if (this.typing) return
    this.typingSince = this.deps.now()
    const tick = () => {
      if (this.deps.now() - this.typingSince > TYPING_MAX_MS) return this.stopTyping()
      void this.api?.sendChatAction(p.chatId as number).catch(() => {})
    }
    tick()
    this.typing = setInterval(tick, TYPING_EVERY_MS)
  }

  private stopTyping() {
    if (this.typing) clearInterval(this.typing)
    this.typing = undefined
  }

  /** Sends text as messages; markdown for answers, plain for the bot's own notes */
  private async say(chatId: number, text: string, markdown = false) {
    const api = this.api
    if (!api) return
    const chunks = markdown ? telegramChunks(text) : [{ html: text, plain: text }]
    for (const chunk of chunks) {
      if (!chunk.plain.trim() && !chunk.html.trim()) continue
      try {
        await api.sendMessage(chatId, chunk.html, markdown ? 'HTML' : undefined)
      } catch (err) {
        if (markdown && err instanceof TelegramApiError && /parse entities|can't parse/i.test(err.message)) {
          try {
            await api.sendMessage(chatId, chunk.plain)
          } catch (err2) {
            this.deps.log('telegram: sending failed', err2)
          }
        } else if (err instanceof TelegramApiError && err.code === 429 && err.retryAfter) {
          await this.deps
            .sleep(err.retryAfter * 1000, this.abort?.signal ?? new AbortController().signal)
            .catch(() => {})
          await api
            .sendMessage(chatId, chunk.html, markdown ? 'HTML' : undefined)
            .catch((e) => this.deps.log('telegram: sending failed', e))
        } else {
          this.deps.log('telegram: sending failed', err)
        }
      }
    }
  }
}
