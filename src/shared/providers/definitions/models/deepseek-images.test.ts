import { createDeepSeek } from '@ai-sdk/deepseek'
import { generateText } from 'ai'
import { describe, expect, it } from 'vitest'

// Regression: @ai-sdk/deepseek dropped image parts silently, so DeepSeek never saw attached images.
// Our pnpm patch sends them as OpenAI-style image_url parts (the DeepSeek API accepts those).
function captureBodies() {
  const bodies: any[] = []
  const fetch = (async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)))
    return new Response(
      JSON.stringify({
        id: '1',
        object: 'chat.completion',
        created: 0,
        model: 'deepseek-flash',
        choices: [{ index: 0, message: { role: 'assistant', content: 'Fox' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    )
  }) as typeof globalThis.fetch
  return { bodies, provider: createDeepSeek({ apiKey: 'k', fetch }) }
}

describe('DeepSeek image input', () => {
  it('sends attached images as image_url parts', async () => {
    const { bodies, provider } = captureBodies()
    await generateText({
      model: provider.chat('deepseek-flash'),
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'What is in the picture?' },
            { type: 'image', image: 'iVBORw0KGgo=', mediaType: 'image/png' },
            { type: 'image', image: new Uint8Array([255, 216, 255]), mediaType: 'image/jpeg' },
          ],
        },
      ],
    })
    expect(bodies[0].messages[0]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: 'What is in the picture?' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,/9j/' } },
      ],
    })
  })

  it('keeps plain string content for text-only messages', async () => {
    const { bodies, provider } = captureBodies()
    await generateText({ model: provider.chat('deepseek-flash'), prompt: 'Hello' })
    expect(bodies[0].messages[0]).toEqual({ role: 'user', content: 'Hello' })
  })
})
