// @vitest-environment node
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tool } from 'ai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { ModelDependencies } from '../../../types/adapters'
import CustomOpenAI from './custom-openai'

/** A server like vLLM with a Mistral tokenizer: no chat_template_kwargs at all, reasoning_effort low / high / max only */
let server: Server
let bodies: Record<string, unknown>[] = []
let baseUrl = ''

beforeEach(async () => {
  bodies = []
  server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => {
      raw += c
    })
    req.on('end', () => {
      const body = JSON.parse(raw)
      bodies.push(body)
      const refuse = (message: string) => {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message, type: 'BadRequestError', param: 'chat_template', code: 400 } }))
      }
      if (body.chat_template_kwargs !== undefined) {
        refuse('chat_template is not supported for Mistral tokenizers. (parameter=chat_template)')
        return
      }
      if (body.reasoning_effort !== undefined && !['low', 'high', 'max'].includes(body.reasoning_effort as string)) {
        refuse(`Unexpected reasoning effort ${body.reasoning_effort}. Supported types are low, high and max.`)
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const chunk = (delta: object, finish: string | null) =>
        `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
      const toolAsked = (body.messages as { role: string }[]).some((m) => m.role === 'tool')
      if (body.tools && !toolAsked) {
        // the model asks for a tool first, and answers after its result: two steps of one reply
        res.write(
          chunk(
            {
              tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{}' } }],
            },
            null
          )
        )
        res.write(chunk({}, 'tool_calls'))
      } else {
        res.write(chunk({ role: 'assistant', content: 'ok' }, null))
        res.write(chunk({}, 'stop'))
      }
      res.end('data: [DONE]\n\n')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(() => server.close())

const dependencies = {
  request: {
    apiRequest: (o: { url: string; method: string; headers: HeadersInit; body: BodyInit }) =>
      fetch(o.url, { method: o.method, headers: o.headers, body: o.body }),
    fetchWithOptions: (url: string, o: RequestInit) => fetch(url, o),
  },
  storage: { saveImage: vi.fn(), getImage: vi.fn() },
  sentry: {
    withScope: (f: (s: object) => void) => f({ setTag: vi.fn(), setExtra: vi.fn() }),
    captureException: vi.fn(),
  },
  getRemoteConfig: () => ({}),
} as unknown as ModelDependencies

function model(modelId: string) {
  return new CustomOpenAI(
    {
      apiKey: 'k',
      apiHost: baseUrl,
      apiPath: '/v1/chat/completions',
      model: { modelId, type: 'chat', capabilities: ['reasoning', 'tool_use'] },
      useProxy: false,
    } as never,
    dependencies
  )
}

async function run(m: CustomOpenAI, thinkingLevel: string, withTool = false) {
  let text = ''
  const tools = withTool
    ? { lookup: tool({ description: 'Look something up', inputSchema: z.object({}), execute: async () => 'found' }) }
    : undefined
  for await (const part of m.chatStream([{ role: 'user', content: 'hi' }], {
    thinkingLevel,
    tools,
    maxSteps: 5,
  } as never)) {
    if (part.type === 'text-delta') text += part.text
    if (part.type === 'error') throw (part as { error: unknown }).error
  }
  return text
}

const kwargs = () => bodies.map((b) => b.chat_template_kwargs !== undefined)
const efforts = () => bodies.map((b) => b.reasoning_effort)

describe('a server that refuses chat_template_kwargs (vLLM with a Mistral tokenizer)', () => {
  it('gets the same request once more without them, and the answer comes', async () => {
    expect(await run(model('mistral-first'), 'high')).toBe('ok')
    expect(kwargs()).toEqual([true, false])
    expect(efforts()).toEqual(['high', 'high'])
  })

  it('is remembered for the model: the next request goes without them at once', async () => {
    await run(model('mistral-remember'), 'high')
    bodies = []
    expect(await run(model('mistral-remember'), 'high')).toBe('ok')
    expect(kwargs()).toEqual([false])
  })

  it('"off" becomes the lowest effort, as such a server cannot switch reasoning off', async () => {
    expect(await run(model('mistral-off'), 'off')).toBe('ok')
    expect(kwargs()).toEqual([true, false])
    expect(efforts()).toEqual([undefined, 'low'])
  })

  it('an effort it does not take is then answered too: medium -> high', async () => {
    expect(await run(model('mistral-medium'), 'medium')).toBe('ok')
    expect(kwargs()).toEqual([true, false, false])
    expect(efforts()).toEqual(['medium', 'medium', 'high'])
  })

  it('every step of a reply goes without them (the model calls a tool, then answers)', async () => {
    expect(await run(model('mistral-steps'), 'high', true)).toBe('ok')
    expect(kwargs()).toEqual([true, false, false])
  })

  it('auto sends neither, and nothing is refused', async () => {
    expect(await run(model('mistral-auto'), 'auto')).toBe('ok')
    expect(kwargs()).toEqual([false])
    expect(efforts()).toEqual([undefined])
  })
})
