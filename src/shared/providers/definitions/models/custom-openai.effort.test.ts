// @vitest-environment node
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tool } from 'ai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { ModelDependencies } from '../../../types/adapters'
import CustomOpenAI from './custom-openai'

/** A server that, like vLLM for some models, does not take a reasoning effort of "high" */
let server: Server
let bodies: Record<string, unknown>[] = []
let baseUrl = ''
/** how the server refuses: a 400 before the stream, or a 200 whose first event is the error */
let refusal: 'status' | 'in-stream' = 'status'

beforeEach(async () => {
  bodies = []
  refusal = 'status'
  server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => {
      raw += c
    })
    req.on('end', () => {
      const body = JSON.parse(raw)
      bodies.push(body)
      if (body.reasoning_effort === 'high') {
        const error = JSON.stringify({
          error: {
            message: 'Unexpected reasoning effort high. Supported types are xhigh (default), medium, and low.',
            type: 'BadRequestError',
            param: null,
            code: 400,
          },
        })
        if (refusal === 'in-stream') {
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          res.end(`data: ${error}\n\n`)
        } else {
          res.writeHead(400, { 'content-type': 'application/json' })
          res.end(error)
        }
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

function model(modelId = 'qwen-effort-test') {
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

async function run(m: CustomOpenAI, withTool = false) {
  let text = ''
  const tools = withTool
    ? { lookup: tool({ description: 'Look something up', inputSchema: z.object({}), execute: async () => 'found' }) }
    : undefined
  for await (const part of m.chatStream([{ role: 'user', content: 'hi' }], {
    thinkingLevel: 'high',
    tools,
    maxSteps: 5,
  } as never)) {
    if (part.type === 'text-delta') text += part.text
    if (part.type === 'error') throw (part as { error: unknown }).error
  }
  return text
}

describe('a reasoning effort the server does not take', () => {
  it('is sent as asked, rejected once, and the same request goes again with the effort the server names', async () => {
    const text = await run(model('qwen-first-use'))
    expect(text).toBe('ok')
    expect(bodies.map((b) => b.reasoning_effort)).toEqual(['high', 'xhigh'])
  })

  it('is remembered for the model: the next request carries the accepted effort at once', async () => {
    await run(model('qwen-remember'))
    bodies = []
    expect(await run(model('qwen-remember'))).toBe('ok')
    expect(bodies.map((b) => b.reasoning_effort)).toEqual(['xhigh'])
  })
})

describe('the same refusal that comes as the first event of a stream', () => {
  it('is handled the same way: one more request with the effort the server names, no error shown', async () => {
    refusal = 'in-stream'
    expect(await run(model('qwen-in-stream'))).toBe('ok')
    expect(bodies.map((b) => b.reasoning_effort)).toEqual(['high', 'xhigh'])
  })
})

describe('a reply of several steps (the model calls a tool, then answers)', () => {
  it('uses the accepted effort in every step, not only in the one that was refused', async () => {
    const text = await run(model('qwen-two-steps'), true)
    expect(text).toBe('ok')
    // step 1: refused, again with the accepted effort; step 2 goes with the accepted effort at once
    expect(bodies.map((b) => b.reasoning_effort)).toEqual(['high', 'xhigh', 'xhigh'])
  })

  it('and so does a reply of several steps whose first request already has the accepted effort', async () => {
    await run(model('qwen-two-steps-b'), true)
    bodies = []
    expect(await run(model('qwen-two-steps-b'), true)).toBe('ok')
    expect(bodies.map((b) => b.reasoning_effort)).toEqual(['xhigh', 'xhigh'])
  })
})
