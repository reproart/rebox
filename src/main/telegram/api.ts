// Rebox: the few Telegram Bot API methods the connector needs. The base URL can be replaced (tests,
// a local Bot API server) with REBOX_TELEGRAM_API.

export class TelegramApiError extends Error {
  constructor(
    message: string,
    /** Telegram's error_code, or 0 for a network failure */
    public code: number,
    public retryAfter?: number
  ) {
    super(message)
    this.name = 'TelegramApiError'
  }
}

export interface TelegramUser {
  id: number
  is_bot?: boolean
  first_name?: string
  last_name?: string
  username?: string
}

export interface TelegramMessage {
  message_id: number
  from?: TelegramUser
  chat: { id: number; type: string }
  text?: string
  /** a voice message: Ogg/Opus */
  voice?: { file_id: string; duration?: number; mime_type?: string; file_size?: number }
  date?: number
}

export interface TelegramFile {
  file_id: string
  file_size?: number
  /** where the file can be downloaded from */
  file_path?: string
}

/** The Bot API lets a bot download files up to this size */
export const TELEGRAM_DOWNLOAD_MAX_BYTES = 20 * 1024 * 1024

export type DownloadLike = (url: string) => Promise<{
  ok: boolean
  status: number
  arrayBuffer(): Promise<ArrayBuffer>
}>

export interface TelegramUpdate {
  update_id: number
  message?: TelegramMessage
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }
) => Promise<{
  ok: boolean
  status: number
  json(): Promise<unknown>
}>

export class TelegramApi {
  constructor(
    private token: string,
    private base = process.env.REBOX_TELEGRAM_API || 'https://api.telegram.org',
    private fetchImpl: FetchLike = fetch as unknown as FetchLike,
    private downloadImpl: DownloadLike = fetch as unknown as DownloadLike
  ) {}

  async call<T>(method: string, params: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
    let res: Awaited<ReturnType<FetchLike>>
    try {
      res = await this.fetchImpl(`${this.base}/bot${this.token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
        signal,
      })
    } catch (err) {
      if (signal?.aborted) throw err
      throw new TelegramApiError(`Network error: ${err instanceof Error ? err.message : String(err)}`, 0)
    }
    let body: {
      ok?: boolean
      result?: T
      description?: string
      error_code?: number
      parameters?: { retry_after?: number }
    }
    try {
      body = (await res.json()) as typeof body
    } catch {
      throw new TelegramApiError(`Telegram answered with HTTP ${res.status} and no JSON`, res.status)
    }
    if (!body.ok) {
      throw new TelegramApiError(
        body.description || `HTTP ${res.status}`,
        body.error_code ?? res.status,
        body.parameters?.retry_after
      )
    }
    return body.result as T
  }

  getMe() {
    return this.call<TelegramUser>('getMe')
  }

  async getUpdates(offset: number | undefined, timeoutSeconds: number, signal?: AbortSignal) {
    // Telegram answers within `timeoutSeconds`; a connection that says nothing for longer is dead
    const guard = new AbortController()
    const timer = setTimeout(() => guard.abort(), (timeoutSeconds + 15) * 1000)
    const onAbort = () => guard.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      return await this.call<TelegramUpdate[]>(
        'getUpdates',
        { offset, timeout: timeoutSeconds, allowed_updates: ['message'] },
        guard.signal
      )
    } catch (err) {
      // the guard fired, not the caller: a network failure, so the poller tries again
      if (guard.signal.aborted && !signal?.aborted) throw new TelegramApiError('Telegram did not answer in time', 0)
      throw err
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }

  sendMessage(chatId: number, text: string, parseMode?: 'HTML') {
    return this.call<TelegramMessage>('sendMessage', {
      chat_id: chatId,
      text,
      ...(parseMode ? { parse_mode: parseMode } : {}),
      link_preview_options: { is_disabled: true },
    })
  }

  getFile(fileId: string) {
    return this.call<TelegramFile>('getFile', { file_id: fileId })
  }

  /** The bytes of a file that getFile named. Throws when it cannot be had. */
  async downloadFile(filePath: string): Promise<Buffer> {
    let res: Awaited<ReturnType<DownloadLike>>
    try {
      res = await this.downloadImpl(`${this.base}/file/bot${this.token}/${filePath}`)
    } catch (err) {
      throw new TelegramApiError(`Network error: ${err instanceof Error ? err.message : String(err)}`, 0)
    }
    if (!res.ok) throw new TelegramApiError(`Telegram answered with HTTP ${res.status} for the file`, res.status)
    const bytes = Buffer.from(await res.arrayBuffer())
    if (bytes.length > TELEGRAM_DOWNLOAD_MAX_BYTES) throw new TelegramApiError('The file is too large', 0)
    return bytes
  }

  sendChatAction(chatId: number, action = 'typing') {
    return this.call<boolean>('sendChatAction', { chat_id: chatId, action })
  }
}
