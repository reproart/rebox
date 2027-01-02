import type { ModelMessage } from 'ai'
import { expect, it, vi } from 'vitest'
import { TAIL_MARKER } from '../../../request-parts'
import type { ModelDependencies } from '../../../types/adapters'
import OpenRouter, { cacheMarks } from './openrouter'

it('marks the cache where the maker of the model wants it', () => {
  expect(cacheMarks('anthropic/claude-haiku-5.5')).toEqual({ life: '1h', steps: true })
  expect(cacheMarks('openai/gpt-6.2-sol:nitro')).toEqual({ steps: false })
  expect(cacheMarks('qwen/qwen3-max')).toEqual({ steps: true })
  for (const id of [
    'openai/gpt-5.4',
    'openai/gpt-oss-120b',
    'deepseek/deepseek-v4.1-flash',
    'google/gemini-4-neon',
    'qwen/qwen4-max',
  ])
    expect(cacheMarks(id), id).toBeUndefined()
})

const messages: ModelMessage[] = [
  {
    role: 'user',
    content: [
      { type: 'text', text: 'question' },
      { type: 'text', text: `${TAIL_MARKER}Current date and time: now` },
    ],
  },
]

/** The body of the request that goes out */
async function sent(modelId: string, sessionId?: string) {
  const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('data: [DONE]\n\n'))
  const model = new OpenRouter({ apiKey: 'k', model: { modelId } }, {} as ModelDependencies)
  try {
    for await (const _ of model.chatStream(messages, { sessionId })) {
      // the request is what matters
    }
  } catch {
    // an empty answer
  }
  const body = JSON.parse(String(fetched.mock.calls[0][1]?.body))
  fetched.mockRestore()
  return body
}

it('names the chat, and puts the mark in front of the tail', async () => {
  const claude = await sent('anthropic/claude-haiku-5.5', 'chat-1')
  expect(claude.session_id).toBe('chat-1')
  const parts = claude.messages[0].content
  expect(parts[0]).toEqual({ type: 'text', text: 'question', cache_control: { type: 'ephemeral', ttl: '1h' } })
  expect(parts[1]).not.toHaveProperty('cache_control')

  const deepseek = await sent('deepseek/deepseek-v4.1-flash', 'chat-1')
  expect(deepseek.session_id).toBe('chat-1')
  expect(JSON.stringify(deepseek)).not.toContain('cache_control')
  expect(await sent('deepseek/deepseek-v4.1-flash')).not.toHaveProperty('session_id')
})
