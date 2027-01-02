import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../models/errors'
import type { ModelDependencies } from '../../../types/adapters'
import { drawWithChatGPT, readPicture } from './chatgpt-images'
import OpenAI from './openai'
import OpenAIResponses from './openai-responses'

const PNG = 'iVBORw0KGgo='
const sse = (...events: object[]) =>
  `${events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join('')}data: [DONE]\n\n`
const drawn = (result = PNG) =>
  sse(
    { type: 'response.created', response: { output: [] } },
    { type: 'response.output_item.done', item: { type: 'image_generation_call', result } },
    // what is at the end has no picture any more
    { type: 'response.completed', response: { output: [] } }
  )
const refusal = (status: number, body: object) => new ApiError(`Status Code ${status}`, JSON.stringify(body), status)
const bodyOf = (send: ReturnType<typeof vi.fn>, n = 0) => JSON.parse(send.mock.calls[n][1].body)

describe('a picture with a ChatGPT account', () => {
  it('is asked of a chat model, which must use its tool, with the pictures to go by and the shape', async () => {
    const send = vi.fn(async () => new Response(drawn()))
    const wish = { prompt: 'a fox', images: [{ imageUrl: 'data:image/png;base64,AA' }], aspectRatio: '3:2' }
    expect(await drawWithChatGPT(send, wish)).toBe(`data:image/png;base64,${PNG}`)
    const body = bodyOf(send)
    expect(body).toMatchObject({
      tools: [{ type: 'image_generation', size: '1536x1024' }],
      tool_choice: { type: 'image_generation' },
      store: false,
      stream: true,
    })
    expect(body.input[0].content).toEqual([
      { type: 'input_text', text: 'a fox' },
      { type: 'input_image', image_url: 'data:image/png;base64,AA', detail: 'auto' },
    ])
    await drawWithChatGPT(send, { prompt: 'a fox', aspectRatio: 'auto' })
    expect(bodyOf(send, 1).tools).toEqual([{ type: 'image_generation' }])
  })

  it('asks the next model when the account does not have the first, and no other time', async () => {
    const none = { detail: "The 'x' model is not supported when using Codex with a ChatGPT account." }
    const send = vi.fn()
    send.mockRejectedValueOnce(refusal(400, none)).mockResolvedValueOnce(new Response(drawn()))
    await drawWithChatGPT(send, { prompt: 'a fox' })
    expect(bodyOf(send, 1).model).not.toBe(bodyOf(send, 0).model)

    send.mockReset().mockRejectedValue(refusal(400, none))
    await expect(drawWithChatGPT(send, { prompt: 'a fox' })).rejects.toThrow(/plan has no pictures here.*not supported/)

    send.mockReset().mockRejectedValue(refusal(429, { error: { message: 'usage limit' } }))
    await expect(drawWithChatGPT(send, { prompt: 'a fox' })).rejects.toThrow(/limit of your ChatGPT plan.*usage limit/)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('says why there is none', async () => {
    const said = sse({ type: 'response.output_item.done', item: { type: 'message', content: [{ text: 'I cannot.' }] } })
    expect(readPicture(said)).toEqual({ said: 'I cannot.' })
    expect(readPicture(sse({ type: 'response.failed', response: { error: { message: 'no' } } })).said).toBe('no')
    await expect(drawWithChatGPT(async () => new Response(said), { prompt: 'x' })).rejects.toThrow('I cannot.')
  })

  it('is drawn by the provider only for an account, as many as asked', async () => {
    const send = vi.fn(async () => new Response(drawn('/9j/4AAQ')))
    const model = (over: object) =>
      new OpenAIResponses(
        { apiKey: 'k', apiHost: 'https://x', apiPath: '/responses', model: { modelId: 'chatgpt-image' }, ...over },
        {} as ModelDependencies
      )
    const seen: string[] = []
    const two = await model({ customFetch: send, forceStatelessResponses: true }).paint(
      { prompt: 'a fox', num: 2 },
      undefined,
      (p) => void seen.push(p)
    )
    expect(two).toEqual(Array(2).fill('data:image/jpeg;base64,/9j/4AAQ'))
    expect(seen).toEqual(two)
    await expect(model({}).paint({ prompt: 'a fox', num: 1 })).rejects.toThrow('support image')
  })
})

it('a picture with a key: GPT Image is not sent the field it refuses', async () => {
  const sent: { url: string; body: Record<string, unknown> }[] = []
  const apiRequest = vi.fn(async (o: { url: string; body: string }) => {
    sent.push({ url: o.url, body: JSON.parse(o.body) })
    return new Response(JSON.stringify({ data: [{ b64_json: PNG }] }), {
      headers: { 'content-type': 'application/json' },
    })
  })
  const deps = { request: { apiRequest } } as unknown as ModelDependencies
  for (const modelId of ['gpt-image-2.6-flare', 'dall-e-3']) {
    const model = new OpenAI({ apiKey: 'k', apiHost: 'https://x/v1', model: { modelId } } as never, deps)
    await model.paint({ prompt: 'a fox', num: 1, aspectRatio: '1:1' })
  }
  expect(sent[0].url).toMatch(/\/images\/generations$/)
  expect(sent[0].body).toEqual({ model: 'gpt-image-2.6-flare', prompt: 'a fox', n: 1, size: '1024x1024' })
  // the older kind has to be asked for it
  expect(sent[1].body.response_format).toBe('b64_json')
})
