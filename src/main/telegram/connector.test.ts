import { describe, expect, it, vi } from 'vitest'
import {
  TELEGRAM_DEFAULT_PROMPT,
  TELEGRAM_PROMPT_MAX,
  type TelegramIncoming,
  type TelegramStatus,
} from '../../shared/telegram'
import { TelegramApiError, type TelegramUpdate } from './api'
import { type ApiLike, type Deps, type PersistedTelegram, TelegramConnector, type VoiceTranscript } from './connector'

const flush = () => new Promise((r) => setTimeout(r, 0))

function setup(
  options: {
    persisted?: PersistedTelegram
    token?: string
    network?: boolean
    window?: boolean
    transcribe?: (audio: Buffer) => Promise<VoiceTranscript>
  } = {}
) {
  const sent: { chatId: number; text: string; mode?: string }[] = []
  const incoming: TelegramIncoming[] = []
  const statuses: TelegramStatus[] = []
  const saved: { persisted: PersistedTelegram; token: string | null | undefined }[] = []
  const queue: TelegramUpdate[] = []
  const actions: number[] = []
  let now = 1_000_000
  let windowOpen = options.window ?? true
  let nextUpdateId = 1
  const failures: Error[] = []
  const sendFailures: Error[] = []

  const api: ApiLike = {
    getMe: vi.fn(async () => ({ id: 77, username: 'rebox_test_bot' })),
    getUpdates: vi.fn(
      (offset: number | undefined, _timeout: number, signal?: AbortSignal) =>
        new Promise<TelegramUpdate[]>((resolve, reject) => {
          const fail = failures.shift()
          if (fail) return reject(fail)
          const take = () => queue.splice(0, queue.length)
          if (queue.length) return resolve(take())
          const timer = setInterval(() => {
            if (queue.length) {
              clearInterval(timer)
              resolve(take())
            }
          }, 2)
          signal?.addEventListener('abort', () => {
            clearInterval(timer)
            reject(new Error('aborted'))
          })
          void offset
        })
    ),
    sendMessage: vi.fn(async (chatId: number, text: string, mode?: 'HTML') => {
      const fail = sendFailures.shift()
      if (fail) throw fail
      sent.push({ chatId, text, mode })
      return { message_id: 1, chat: { id: chatId, type: 'private' } }
    }),
    sendChatAction: vi.fn(async (chatId: number) => {
      actions.push(chatId)
      return true
    }),
    getFile: vi.fn(async (fileId: string) => ({ file_id: fileId, file_path: `voice/${fileId}.oga` })),
    downloadFile: vi.fn(async () => Buffer.from('ogg-bytes')),
  } as unknown as ApiLike

  const deps: Deps = {
    createApi: () => api,
    load: () => ({ persisted: options.persisted ?? {}, token: options.token }),
    save: (persisted, token) => saved.push({ persisted: { ...persisted }, token }),
    deliver: (i) => {
      if (!windowOpen) return false
      incoming.push(i)
      return true
    },
    onStatus: (s) => statuses.push(s),
    networkAllowed: () => options.network !== false,
    transcribeVoice: options.transcribe,
    log: () => {},
    now: () => now,
    randomCode: () => 'ABCD2345',
    sleep: async () => {},
  }
  const connector = new TelegramConnector(deps)

  const message = (
    userId: number,
    text: string | undefined,
    chatType = 'private',
    chatId = userId * 10
  ): TelegramUpdate => ({
    update_id: nextUpdateId++,
    message: {
      message_id: nextUpdateId,
      from: { id: userId, first_name: `User${userId}` },
      chat: { id: chatId, type: chatType },
      text,
    },
  })
  const voiceMessage = (userId: number, fileSize?: number): TelegramUpdate => ({
    update_id: nextUpdateId++,
    message: {
      message_id: nextUpdateId,
      from: { id: userId, first_name: `User${userId}` },
      chat: { id: userId * 10, type: 'private' },
      voice: { file_id: 'v1', duration: 4, mime_type: 'audio/ogg', file_size: fileSize },
    },
  })
  return {
    connector,
    api,
    voiceMessage,
    sent,
    incoming,
    statuses,
    saved,
    queue,
    actions,
    failures,
    sendFailures,
    message,
    advance: (ms: number) => {
      now += ms
    },
    closeWindow: () => {
      windowOpen = false
      connector.windowGone()
    },
    openWindow: () => {
      windowOpen = true
      connector.windowReady()
    },
  }
}

async function paired(extra: PersistedTelegram = {}) {
  const t = setup()
  await t.connector.connect({ token: 'T', sessionId: 'chat-1', sessionName: 'Work' })
  t.connector.windowReady()
  await t.connector.handleUpdate(t.message(5, 'ABCD2345'))
  t.connector.setOptions(extra)
  t.sent.length = 0
  return t
}

describe('connecting', () => {
  it('checks the token, keeps it, and shows a pairing code', async () => {
    const t = setup()
    const status = await t.connector.connect({ token: ' 123:abc ', sessionId: 'chat-1', sessionName: 'Work' })
    expect(status).toMatchObject({
      state: 'waiting-pairing',
      bot: { username: 'rebox_test_bot' },
      pairingCode: 'ABCD2345',
      sessionId: 'chat-1',
    })
    expect(t.saved.at(-1)?.token).toBe('123:abc')
    expect(status.restrictedTools).toBe(true)
    expect(status.mirrorAll).toBe(false)
    t.connector.stop()
  })

  it('says it plainly when Telegram refuses the token, and keeps nothing', async () => {
    const t = setup()
    ;(t.api.getMe as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new TelegramApiError('Unauthorized', 401))
    await expect(t.connector.connect({ token: 'bad', sessionId: 'c' })).rejects.toThrow(/does not accept this token/)
    expect(t.saved).toEqual([])
    expect(t.connector.status().state).toBe('off')
  })

  it('does nothing while the app may not use the network', async () => {
    const t = setup({ network: false })
    await expect(t.connector.connect({ token: 'T', sessionId: 'c' })).rejects.toThrow(/Background network is off/)
  })

  it('disconnect forgets the token and the account, keeps the two options', async () => {
    const t = await paired({ restrictedTools: false, mirrorAll: true })
    t.connector.disconnect()
    expect(t.saved.at(-1)).toEqual({ persisted: { restrictedTools: false, mirrorAll: true }, token: null })
    expect(t.connector.status()).toMatchObject({
      state: 'off',
      user: undefined,
      restrictedTools: false,
      mirrorAll: true,
    })
  })

  it('starts again after a restart with the saved token', async () => {
    const t = setup({
      persisted: { enabled: true, sessionId: 'c', userId: 5, chatId: 50, botUsername: 'b' },
      token: 'T',
    })
    t.connector.start()
    expect(t.connector.status().state).toBe('connected')
    await flush()
    expect((t.api.getUpdates as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(0)
    t.connector.stop()
  })

  it('does not start without the network permission', () => {
    const t = setup({ persisted: { enabled: true, sessionId: 'c' }, token: 'T', network: false })
    t.connector.start()
    expect(t.connector.status()).toMatchObject({ state: 'off', error: expect.stringContaining('Background network') })
  })
})

describe('pairing and who is answered', () => {
  it('links the account that sends the code, with or without /start', async () => {
    const t = setup()
    await t.connector.connect({ token: 'T', sessionId: 'chat-1', sessionName: 'Work' })
    await t.connector.handleUpdate(t.message(5, '/start abcd-2345'))
    expect(t.connector.status()).toMatchObject({
      state: 'connected',
      user: { id: 5, name: 'User5' },
      pairingCode: undefined,
    })
    expect(t.sent[0].text).toContain('Connected to the Rebox chat "Work"')
    expect(t.saved.at(-1)?.persisted).toMatchObject({ userId: 5, chatId: 50 })
    t.connector.stop()
  })

  it('answers a wrong code, then goes silent after five tries', async () => {
    const t = setup()
    await t.connector.connect({ token: 'T', sessionId: 'c' })
    for (let i = 0; i < 6; i++) await t.connector.handleUpdate(t.message(9, `WRONG${i}`))
    expect(t.sent.map((s) => s.text)).toEqual(Array(5).fill('That is not the pairing code.'))
    await t.connector.handleUpdate(t.message(9, 'ABCD2345'))
    expect(t.connector.status().user).toBeUndefined() // even the right code is refused while locked out
    t.advance(11 * 60 * 1000)
    await t.connector.handleUpdate(t.message(9, 'ABCD2345'))
    expect(t.connector.status().user?.id).toBe(9)
    t.connector.stop()
  })

  it('tells a stranger how to link on /start, without counting it as a failure', async () => {
    const t = setup()
    await t.connector.connect({ token: 'T', sessionId: 'c' })
    for (let i = 0; i < 8; i++) await t.connector.handleUpdate(t.message(9, '/start'))
    expect(t.sent).toHaveLength(8)
    await t.connector.handleUpdate(t.message(9, 'ABCD2345'))
    expect(t.connector.status().user?.id).toBe(9)
    t.connector.stop()
  })

  it('ignores everyone but the linked account, silently, also in groups', async () => {
    const t = await paired()
    await t.connector.handleUpdate(t.message(6, 'hello from a stranger'))
    await t.connector.handleUpdate(t.message(6, '/status'))
    await t.connector.handleUpdate(t.message(6, 'ABCD2345'))
    await t.connector.handleUpdate(t.message(5, 'hello in a group', 'supergroup', -100))
    expect(t.incoming).toEqual([])
    expect(t.sent).toEqual([])
    expect(t.connector.status().user?.id).toBe(5)
    t.connector.stop()
  })

  it('can forget the account and link another', async () => {
    const t = await paired()
    t.connector.unpair()
    expect(t.connector.status()).toMatchObject({ state: 'waiting-pairing', user: undefined, pairingCode: 'ABCD2345' })
    await t.connector.handleUpdate(t.message(5, 'text from the old account'))
    expect(t.incoming).toEqual([])
    await t.connector.handleUpdate(t.message(8, 'ABCD2345'))
    expect(t.connector.status().user?.id).toBe(8)
    t.connector.stop()
  })
})

describe('messages from the linked account', () => {
  it('go into the chat, restricted by default', async () => {
    const t = await paired()
    await t.connector.handleUpdate(t.message(5, 'What is the weather?'))
    expect(t.incoming).toEqual([
      { sessionId: 'chat-1', text: 'What is the weather?', restricted: true, prompt: TELEGRAM_DEFAULT_PROMPT },
    ])
    t.connector.setOptions({ restrictedTools: false })
    await t.connector.handleUpdate(t.message(5, 'and now?'))
    expect(t.incoming.at(-1)?.restricted).toBe(false)
    t.connector.stop()
  })

  it("carry the instructions for the answer: the default text, the user's own, or none", async () => {
    const t = await paired()
    expect(t.connector.status().answerPrompt).toBe(TELEGRAM_DEFAULT_PROMPT)
    t.connector.setOptions({ answerPrompt: '  Answer in two sentences.  ' })
    await t.connector.handleUpdate(t.message(5, 'q1'))
    expect(t.incoming.at(-1)?.prompt).toBe('Answer in two sentences.')
    t.connector.setOptions({ answerPrompt: '' })
    await t.connector.handleUpdate(t.message(5, 'q2'))
    expect(t.incoming.at(-1)?.prompt).toBe('')
    expect(t.connector.status().answerPrompt).toBe('')
    t.connector.setOptions({ answerPrompt: null })
    expect(t.connector.status().answerPrompt).toBe(TELEGRAM_DEFAULT_PROMPT)
    t.connector.stop()
  })

  it('cap the instructions at the limit, and keep them over a disconnect', async () => {
    const t = await paired()
    t.connector.setOptions({ answerPrompt: 'x'.repeat(TELEGRAM_PROMPT_MAX + 500) })
    expect(t.connector.status().answerPrompt).toHaveLength(TELEGRAM_PROMPT_MAX)
    t.connector.disconnect()
    expect(t.connector.status().answerPrompt).toHaveLength(TELEGRAM_PROMPT_MAX)
  })

  it('refuses what is not text, and answers /help, /status and unknown commands itself', async () => {
    const t = await paired()
    await t.connector.handleUpdate(t.message(5, undefined))
    await t.connector.handleUpdate(t.message(5, '/help'))
    await t.connector.handleUpdate(t.message(5, '/status'))
    await t.connector.handleUpdate(t.message(5, '/nope'))
    expect(t.incoming).toEqual([])
    expect(t.sent.map((s) => s.text)).toEqual([
      'Only text and voice messages are supported for now.',
      expect.stringContaining('linked to the Rebox chat "Work"'),
      expect.stringContaining('Rebox window: open'),
      'Unknown command. /help',
    ])
    expect(t.sent[1].text).toContain('without Shell')
    t.connector.stop()
  })

  it('wait while the window is closed, with one notice, and are handed over in order when it opens', async () => {
    const t = await paired()
    t.closeWindow()
    await t.connector.handleUpdate(t.message(5, 'first'))
    await t.connector.handleUpdate(t.message(5, 'second'))
    expect(t.sent.map((s) => s.text)).toEqual([
      'Rebox is not open on the computer. Your message waits; I answer when it opens.',
    ])
    expect(t.connector.status().pending).toBe(2)
    t.openWindow()
    expect(t.incoming.map((i) => i.text)).toEqual(['first', 'second'])
    expect(t.connector.status().pending).toBe(0)
    t.connector.stop()
  })

  it('drop messages that waited more than an hour, and keep at most twenty', async () => {
    const t = await paired()
    t.closeWindow()
    await t.connector.handleUpdate(t.message(5, 'stale'))
    t.advance(61 * 60 * 1000)
    for (let i = 0; i < 25; i++) await t.connector.handleUpdate(t.message(5, `m${i}`))
    t.openWindow()
    expect(t.incoming).toHaveLength(20)
    expect(t.incoming[0].text).toBe('m5')
    expect(t.incoming.some((i) => i.text === 'stale')).toBe(false)
    t.connector.stop()
  })
})

describe('answers', () => {
  it('go to Telegram for a message that came from Telegram, as HTML', async () => {
    const t = await paired()
    await t.connector.reply({ sessionId: 'chat-1', origin: 'telegram', text: 'It is **sunny**.' })
    expect(t.sent).toEqual([{ chatId: 50, text: 'It is <b>sunny</b>.', mode: 'HTML' }])
    t.connector.stop()
  })

  it('stay on the computer for a message typed there, unless everything is mirrored', async () => {
    const t = await paired()
    await t.connector.reply({ sessionId: 'chat-1', origin: 'local', text: 'typed on the computer' })
    expect(t.sent).toEqual([])
    t.connector.setOptions({ mirrorAll: true })
    await t.connector.reply({ sessionId: 'chat-1', origin: 'local', text: 'typed on the computer' })
    expect(t.sent).toHaveLength(1)
    t.connector.stop()
  })

  it('are not sent for another chat, or when nobody is linked', async () => {
    const t = await paired()
    await t.connector.reply({ sessionId: 'other-chat', origin: 'telegram', text: 'x' })
    expect(t.sent).toEqual([])
    t.connector.unpair()
    await t.connector.reply({ sessionId: 'chat-1', origin: 'telegram', text: 'x' })
    expect(t.sent).toEqual([])
    t.connector.stop()
  })

  it('fall back to plain text when Telegram cannot parse the HTML', async () => {
    const t = await paired()
    t.sendFailures.push(new TelegramApiError("Bad Request: can't parse entities", 400))
    await t.connector.reply({ sessionId: 'chat-1', origin: 'telegram', text: '**bold** answer' })
    expect(t.sent).toEqual([{ chatId: 50, text: 'bold answer', mode: undefined }])
    t.connector.stop()
  })

  it('are cut into messages Telegram accepts', async () => {
    const t = await paired()
    await t.connector.reply({
      sessionId: 'chat-1',
      origin: 'telegram',
      text: `${'word '.repeat(2000)}\n\n${'more '.repeat(2000)}`,
    })
    expect(t.sent.length).toBeGreaterThan(2)
    expect(t.sent.every((s) => s.text.length <= 4096)).toBe(true)
    t.connector.stop()
  })

  it('show "typing" while the chat works, and stop after', async () => {
    vi.useFakeTimers()
    try {
      const t = await paired()
      t.connector.setBusy('chat-1', true)
      expect(t.actions).toEqual([50])
      await vi.advanceTimersByTimeAsync(9500)
      expect(t.actions.length).toBe(3)
      t.connector.setBusy('chat-1', false)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(t.actions.length).toBe(3)
      t.connector.setBusy('other', true)
      expect(t.actions.length).toBe(3)
      t.connector.stop()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('polling', () => {
  it('reads updates, moves its offset on, and handles each', async () => {
    const t = await paired()
    const first = t.message(5, 'one')
    const second = t.message(5, 'two')
    t.queue.push(first, second)
    await new Promise((r) => setTimeout(r, 40))
    expect(t.incoming.map((i) => i.text)).toEqual(['one', 'two'])
    const calls = (t.api.getUpdates as ReturnType<typeof vi.fn>).mock.calls
    expect(calls.at(-1)?.[0]).toBe(second.update_id + 1)
    t.connector.stop()
  })

  it('shows an error and tries again after a network failure', async () => {
    const t = await paired()
    t.connector.stop()
    const t2 = setup({ persisted: { enabled: true, sessionId: 'c', userId: 5, chatId: 50 }, token: 'T' })
    t2.failures.push(new TelegramApiError('Network error: down', 0))
    t2.connector.start()
    await new Promise((r) => setTimeout(r, 20))
    expect(t2.statuses.some((s) => s.state === 'error' && s.error?.includes('down'))).toBe(true)
    expect(t2.connector.status().state).toBe('connected') // recovered on the retry
    t2.connector.stop()
  })

  it('stops and says so when Telegram revokes the token', async () => {
    const t = setup({ persisted: { enabled: true, sessionId: 'c', userId: 5, chatId: 50 }, token: 'T' })
    t.failures.push(new TelegramApiError('Unauthorized', 401))
    t.connector.start()
    await new Promise((r) => setTimeout(r, 20))
    expect(t.connector.status()).toMatchObject({ state: 'error', error: expect.stringContaining('no longer accepts') })
    const calls = (t.api.getUpdates as ReturnType<typeof vi.fn>).mock.calls.length
    await new Promise((r) => setTimeout(r, 20))
    expect((t.api.getUpdates as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls)
  })

  it('names a second reader of the same bot', async () => {
    const t = setup({ persisted: { enabled: true, sessionId: 'c', userId: 5, chatId: 50 }, token: 'T' })
    t.failures.push(new TelegramApiError('Conflict: terminated by other getUpdates request', 409))
    t.connector.start()
    await new Promise((r) => setTimeout(r, 20))
    expect(t.statuses.some((s) => s.error?.includes('Another program'))).toBe(true)
    t.connector.stop()
  })
})

describe('voice messages', () => {
  async function pairedWith(transcribe?: (audio: Buffer) => Promise<VoiceTranscript>) {
    const t = setup({ transcribe })
    await t.connector.connect({ token: 'T', sessionId: 'chat-1', sessionName: 'Work' })
    t.connector.windowReady()
    await t.connector.handleUpdate(t.message(5, 'ABCD2345'))
    t.sent.length = 0
    return t
  }

  it('recognizes the words, shows them back and handles them as a text message', async () => {
    const transcribe = vi.fn(async () => ({ ok: true as const, text: ' what is the weather ' }))
    const t = await pairedWith(transcribe)
    await t.connector.handleUpdate(t.voiceMessage(5))
    expect(t.api.getFile).toHaveBeenCalledWith('v1')
    expect(transcribe).toHaveBeenCalledWith(Buffer.from('ogg-bytes'))
    expect(t.sent.map((s) => s.text)).toEqual(['🎤 what is the weather'])
    expect(t.incoming).toHaveLength(1)
    expect(t.incoming[0]).toMatchObject({ sessionId: 'chat-1', text: 'what is the weather' })
    expect(t.actions).toContain(50)
    t.connector.stop()
  })

  it('tells what went wrong and sends nothing to the chat', async () => {
    const failing = await pairedWith(async () => ({ ok: false, error: 'Voice messages need the speech model.' }))
    await failing.connector.handleUpdate(failing.voiceMessage(5))
    expect(failing.sent.map((s) => s.text)).toEqual(['Voice messages need the speech model.'])
    expect(failing.incoming).toEqual([])
    failing.connector.stop()

    const silent = await pairedWith(async () => ({ ok: true, text: '  ' }))
    await silent.connector.handleUpdate(silent.voiceMessage(5))
    expect(silent.sent[0].text).toContain('could not make out any speech')
    expect(silent.incoming).toEqual([])
    silent.connector.stop()

    const crashing = await pairedWith(async () => {
      throw new Error('boom')
    })
    await crashing.connector.handleUpdate(crashing.voiceMessage(5))
    expect(crashing.sent[0].text).toBe('Could not recognize the voice message.')
    crashing.connector.stop()
  })

  it('says so when the file cannot be downloaded or is too large', async () => {
    const t = await pairedWith(async () => ({ ok: true, text: 'x' }))
    ;(t.api.downloadFile as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('network'))
    await t.connector.handleUpdate(t.voiceMessage(5))
    expect(t.sent[0].text).toContain('Could not download')
    await t.connector.handleUpdate(t.voiceMessage(5, 30 * 1024 * 1024))
    expect(t.sent[1].text).toContain('too large')
    expect(t.incoming).toEqual([])
    t.connector.stop()
  })

  it('keeps the old answer where there is no recognizer, and ignores a stranger', async () => {
    const t = await pairedWith(undefined)
    await t.connector.handleUpdate(t.voiceMessage(5))
    expect(t.sent[0].text).toBe('Only text messages are supported for now.')
    t.connector.stop()
    const transcribe = vi.fn(async () => ({ ok: true as const, text: 'hi' }))
    const u = await pairedWith(transcribe)
    await u.connector.handleUpdate(u.voiceMessage(6))
    expect(transcribe).not.toHaveBeenCalled()
    expect(u.sent).toEqual([])
    u.connector.stop()
  })
})

describe('notify', () => {
  it('sends a message of its own to the linked account, and only when connected', async () => {
    const t = await paired()
    expect(await t.connector.notify('⏰ Digest\n\nNews')).toBe(true)
    expect(t.sent.at(-1)).toMatchObject({ chatId: 50 })
    expect(t.sent.at(-1)?.text).toContain('Digest')
    t.connector.stop()

    const unlinked = setup()
    await unlinked.connector.connect({ token: 'T', sessionId: 'chat-1' })
    expect(await unlinked.connector.notify('x')).toBe(false)
    expect(unlinked.sent).toEqual([])
    unlinked.connector.stop()
    expect(await setup().connector.notify('x')).toBe(false)
  })
})
