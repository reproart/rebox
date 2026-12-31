import http from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LocalApiSettings } from '../../shared/local-api'
import { type BridgeResult, createLocalApiServer } from './server'

const TOKEN = 'test-token-123'
let port = 0
let closer: (() => Promise<void>) | undefined

async function start(
  options: { debug?: boolean; bridge?: (op: string, params: Record<string, unknown>) => BridgeResult } = {}
) {
  const settings: LocalApiSettings = { enabled: true, port: 0, token: TOKEN, debug: options.debug ?? false }
  const bridge = vi.fn(async (op: string, params: Record<string, unknown>) =>
    options.bridge ? options.bridge(op, params) : ({ ok: true, result: { op, params } } as BridgeResult)
  )
  const server = createLocalApiServer({
    getSettings: () => settings,
    bridge: bridge as never,
    now: () => Date.now(),
    log: () => {},
  })
  port = await server.listen(0)
  settings.port = port
  closer = () => server.close()
  return { bridge }
}

afterEach(async () => {
  await closer?.()
  closer = undefined
})

function call(
  method: string,
  path: string,
  options: { body?: unknown; headers?: Record<string, string>; raw?: string; auth?: boolean } = {}
): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const payload = options.raw ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined)
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          ...(options.auth === false ? {} : { Authorization: `Bearer ${TOKEN}` }),
          ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...options.headers,
        },
      },
      (res) => {
        let text = ''
        res.on('data', (c) => {
          text += c
        })
        res.on('end', () => resolve({ status: res.statusCode ?? 0, json: text ? JSON.parse(text) : null }))
      }
    )
    req.on('error', reject)
    if (payload !== undefined) req.write(payload)
    req.end()
  })
}

describe('the local API server', () => {
  it('answers a request with the token, and hands it to the window', async () => {
    const { bridge } = await start()
    const res = await call('GET', '/v1/chats?limit=5')
    expect(res.status).toBe(200)
    expect(res.json).toEqual({ op: 'chats.list', params: { limit: 5 } })
    expect(bridge).toHaveBeenCalledTimes(1)
  })

  it('does nothing without the token, from a web page, or for another host', async () => {
    const { bridge } = await start()
    expect((await call('GET', '/v1/chats', { auth: false })).status).toBe(401)
    expect((await call('GET', '/v1/chats', { headers: { Origin: 'https://evil.example' } })).status).toBe(403)
    expect((await call('GET', '/v1/chats', { headers: { Host: 'evil.example' } })).status).toBe(403)
    expect(bridge).not.toHaveBeenCalled()
  })

  it('wants JSON for what changes something, and refuses a body that is not an object', async () => {
    await start()
    const form = await new Promise<number>((resolve) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path: '/v1/notes',
          headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'text/plain' },
        },
        (res) => resolve(res.statusCode ?? 0)
      )
      req.end('text=hi')
    })
    expect(form).toBe(415)
    expect((await call('POST', '/v1/notes', { raw: '[1]' })).status).toBe(400)
    expect((await call('POST', '/v1/notes', { raw: '{bad' })).json.error.code).toBe('bad_json')
  })

  it('checks what is sent: a note needs text, a message needs text and a sane wait', async () => {
    await start()
    expect((await call('POST', '/v1/notes', { body: {} })).status).toBe(400)
    expect((await call('POST', '/v1/chats/c1/messages', { body: { text: '' } })).status).toBe(400)
    expect((await call('POST', '/v1/chats/c1/messages', { body: { text: 'x', timeoutSeconds: 99999 } })).status).toBe(
      400
    )
  })

  it('gives a message its defaults, the chat id and the name of the client, and says 202 when the answer comes later', async () => {
    const { bridge } = await start()
    const res = await call('POST', '/v1/chats/c1/messages', {
      body: { text: 'hello' },
      headers: { 'X-Rebox-Client': 'my-script' },
    })
    expect(res.status).toBe(202)
    expect(bridge.mock.calls[0][1]).toMatchObject({
      chatId: 'c1',
      text: 'hello',
      generate: true,
      wait: false,
      client: 'my-script',
    })
    // waiting for the answer, or not asking for one, is a plain 200
    expect((await call('POST', '/v1/chats/c1/messages', { body: { text: 'a', wait: true } })).status).toBe(200)
    expect((await call('POST', '/v1/chats/c1/messages', { body: { text: 'a', generate: false } })).status).toBe(200)
  })

  it('makes a note or a chat with 201, and passes a failure of the window on', async () => {
    await start({
      bridge: (op) =>
        op === 'chats.create'
          ? { ok: false, error: { status: 503, code: 'no_window', message: 'closed' } }
          : { ok: true, result: { id: 'n1' } },
    })
    expect((await call('POST', '/v1/notes', { body: { text: 'idea' } })).status).toBe(201)
    const failed = await call('POST', '/v1/chats', { body: {} })
    expect(failed.status).toBe(503)
    expect(failed.json.error.code).toBe('no_window')
  })

  it('keeps the debug endpoint shut unless it is switched on', async () => {
    await start()
    expect((await call('GET', '/v1/debug/last-request')).json.error.code).toBe('debug_off')
    await closer?.()
    await start({ debug: true })
    expect((await call('GET', '/v1/debug/last-request')).status).toBe(200)
  })

  it('tells an unknown endpoint from a wrong method', async () => {
    await start()
    expect((await call('GET', '/v1/nothing')).status).toBe(404)
    expect((await call('DELETE', '/v1/chats')).status).toBe(405)
  })

  it('limits how many answers can be asked for in a minute', async () => {
    await start()
    const results: number[] = []
    for (let i = 0; i < 22; i++)
      results.push((await call('POST', '/v1/chats/c1/messages', { body: { text: `m${i}` } })).status)
    expect(results.filter((s) => s === 202)).toHaveLength(20)
    expect(results.filter((s) => s === 429)).toHaveLength(2)
    // a message that asks for no answer costs nothing
    expect((await call('POST', '/v1/chats/c1/messages', { body: { text: 'quiet', generate: false } })).status).toBe(200)
  })
  it('checks the settings in words before the window sees them, and counts every request that asks for an answer', async () => {
    const { bridge } = await start()
    const bad = await call('PUT', '/v1/settings', { body: { apiKey: 'x' } })
    expect(bad.status).toBe(400)
    expect(bad.json.error.message).toContain('cannot be changed through the API')
    expect((await call('PUT', '/v1/settings', { body: { chatMemory: 'sometimes' } })).status).toBe(400)
    expect(bridge).not.toHaveBeenCalled()
    const good = await call('PUT', '/v1/settings', { body: { chatMemory: 'all', notesForModel: true } })
    expect(good.status).toBe(200)
    expect(bridge.mock.calls[0][1]).toMatchObject({ chatMemory: 'all', notesForModel: true })

    // an edit that resends and a regeneration are answers too: 202, or 200 when waited for
    expect((await call('PATCH', '/v1/chats/c1/messages/m1', { body: { text: 'x' } })).status).toBe(200)
    expect((await call('PATCH', '/v1/chats/c1/messages/m1', { body: { text: 'x', resend: true } })).status).toBe(202)
    expect((await call('POST', '/v1/chats/c1/messages/m1/regenerate', { body: {} })).status).toBe(202)
    expect((await call('POST', '/v1/chats/c1/messages/m1/regenerate', { body: { wait: true } })).status).toBe(200)
    expect((await call('POST', '/v1/chats/c1/chapters', { body: {} })).status).toBe(201)
    expect((await call('DELETE', '/v1/chats/c1')).status).toBe(200)
  })
})
