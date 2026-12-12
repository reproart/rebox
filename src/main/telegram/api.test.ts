import { describe, expect, it, vi } from 'vitest'
import { type FetchLike, TelegramApi, TelegramApiError } from './api'

const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body })

describe('TelegramApi', () => {
  it('posts JSON to /bot<token>/<method> and returns the result', async () => {
    const fetchImpl = vi.fn(async () => reply({ ok: true, result: { id: 1, username: 'bot' } }))
    const api = new TelegramApi('123:abc', 'https://tg.example', fetchImpl as unknown as FetchLike)
    expect(await api.getMe()).toEqual({ id: 1, username: 'bot' })
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://tg.example/bot123:abc/getMe',
      expect.objectContaining({ method: 'POST', body: '{}' })
    )
  })

  it('turns an error answer into TelegramApiError with its code and retry_after', async () => {
    const fetchImpl = async () =>
      reply({ ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 7 } }, 429)
    const api = new TelegramApi('t', 'https://tg.example', fetchImpl as unknown as FetchLike)
    await expect(api.sendMessage(1, 'x')).rejects.toMatchObject({ name: 'TelegramApiError', code: 429, retryAfter: 7 })
  })

  it('reports a network failure with code 0, and an answer that is not JSON', async () => {
    const down = new TelegramApi('t', 'https://tg.example', (async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as FetchLike)
    await expect(down.getMe()).rejects.toMatchObject({ code: 0, message: expect.stringContaining('ECONNREFUSED') })
    const html = new TelegramApi('t', 'https://tg.example', (async () => ({
      ok: false,
      status: 502,
      json: async () => {
        throw new Error('not json')
      },
    })) as unknown as FetchLike)
    await expect(html.getMe()).rejects.toBeInstanceOf(TelegramApiError)
  })

  it('sends getUpdates with the offset, the long-poll timeout and only messages', async () => {
    const fetchImpl = vi.fn(async () => reply({ ok: true, result: [] }))
    const api = new TelegramApi('t', 'https://tg.example', fetchImpl as unknown as FetchLike)
    await api.getUpdates(42, 25)
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body)
    expect(body).toEqual({ offset: 42, timeout: 25, allowed_updates: ['message'] })
  })

  it('gives up on a poll that never answers, as a network failure; an abort by the caller stays an abort', async () => {
    vi.useFakeTimers()
    try {
      const never: FetchLike = (_url, init) =>
        new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
      const api = new TelegramApi('t', 'https://tg.example', never)
      const stuck = api.getUpdates(undefined, 1)
      const expectation = expect(stuck).rejects.toMatchObject({ code: 0, message: 'Telegram did not answer in time' })
      await vi.advanceTimersByTimeAsync(16_500)
      await expectation

      const controller = new AbortController()
      const cancelled = api.getUpdates(undefined, 25, controller.signal)
      const expectAbort = expect(cancelled).rejects.toThrow('aborted')
      controller.abort()
      await expectAbort
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends HTML only when asked, and always without link previews', async () => {
    const fetchImpl = vi.fn(async () =>
      reply({ ok: true, result: { message_id: 1, chat: { id: 5, type: 'private' } } })
    )
    const api = new TelegramApi('t', 'https://tg.example', fetchImpl as unknown as FetchLike)
    await api.sendMessage(5, 'plain')
    await api.sendMessage(5, '<b>x</b>', 'HTML')
    const bodies = fetchImpl.mock.calls.map((c) => JSON.parse((c as unknown as [string, { body: string }])[1].body))
    expect(bodies[0]).toEqual({ chat_id: 5, text: 'plain', link_preview_options: { is_disabled: true } })
    expect(bodies[1]).toMatchObject({ parse_mode: 'HTML' })
  })

  it('asks for a file by its id and downloads it from /file/bot<token>/<path>', async () => {
    const fetchImpl = vi.fn(async () => reply({ ok: true, result: { file_id: 'v1', file_path: 'voice/1.oga' } }))
    const download = vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    }))
    const api = new TelegramApi('123:abc', 'https://tg.example', fetchImpl as unknown as FetchLike, download)
    expect((await api.getFile('v1')).file_path).toBe('voice/1.oga')
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://tg.example/bot123:abc/getFile',
      expect.objectContaining({ body: '{"file_id":"v1"}' })
    )
    expect(await api.downloadFile('voice/1.oga')).toEqual(Buffer.from([1, 2, 3]))
    expect(download).toHaveBeenCalledWith('https://tg.example/file/bot123:abc/voice/1.oga')
  })

  it('reports a failed download', async () => {
    const api = new TelegramApi('t', 'https://tg.example', undefined, (async () => ({
      ok: false,
      status: 404,
      arrayBuffer: async () => new ArrayBuffer(0),
    })) as never)
    await expect(api.downloadFile('x')).rejects.toMatchObject({ code: 404 })
  })
})
