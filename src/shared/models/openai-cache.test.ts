import { describe, expect, it, vi } from 'vitest'
import { TAIL_MARKER } from '../request-parts'
import { ApiError } from './errors'
import { markedInput, takesMarks, withCacheMarks } from './openai-cache'

const text = (t: string) => ({ type: 'input_text', text: t })
const tail = text(`${TAIL_MARKER}Current date and time: now`)
const user = (...content: object[]) => ({ role: 'user', content })
const answer = { role: 'assistant', content: [{ type: 'output_text', text: 'answer' }] }
/** "item.part" of every mark */
const marks = (input: unknown[]) =>
  (input as { content?: unknown }[]).flatMap((x, i) =>
    Array.isArray(x.content) ? x.content.flatMap((p, k) => (p.prompt_cache_breakpoint ? [`${i}.${k}`] : [])) : []
  )

describe('marks of the cache', () => {
  it('stand in front of the tail, and again at the same place in the next request', () => {
    const first = markedInput([user(text('a'), tail)])
    expect(marks(first)).toEqual(['0.0'])
    const second = markedInput([user(text('a')), answer, user(text('b'), tail)])
    expect(marks(second)).toEqual(['0.0', '2.0'])
    expect((second[0] as { content: object[] }).content[0]).toEqual((first[0] as { content: object[] }).content[0])
    expect(marks(markedInput([user(text('a')), answer, user(text('b')), answer, user(text('c'), tail)]))).toEqual([
      '2.0',
      '4.0',
    ])
  })
  it('stand behind the system prompt too, three in all: the fourth is that of OpenAI', () => {
    const input = [{ role: 'developer', content: 'be brief' }, user(text('a')), answer, user(text('b'), tail)]
    const out = markedInput(input)
    expect(marks(out)).toEqual(['0.0', '1.0', '3.0'])
    expect((out[0] as { content: object[] }).content).toEqual([
      { type: 'input_text', text: 'be brief', prompt_cache_breakpoint: { mode: 'explicit' } },
    ])
    // what was given stays as it was
    expect(marks(input)).toEqual([])
  })
  it('are not put where they may not stand', () => {
    const call = { type: 'function_call_output', call_id: 't', output: 'x' }
    const picture = user({ type: 'input_image', image_url: 'data:' }, tail)
    expect(marks(markedInput([picture, call, user(tail)]))).toEqual([])
  })
  it('are of the other name in Chat Completions', () => {
    const part = (t: string) => ({ type: 'text', text: t })
    const out = markedInput([{ role: 'system', content: 's' }, user(part('a'), part(tail.text))], 'text')
    expect(marks(out)).toEqual(['0.0', '1.0'])
    expect((out[0] as { content: object[] }).content[0]).toMatchObject({ type: 'text', text: 's' })
  })
  it('are for the models that know them', () => {
    expect(['gpt-6-luna', 'gpt-6.2-sol', 'gpt-5.6-sol', 'gpt-10'].every(takesMarks)).toBe(true)
    expect(['gpt-5.5', 'gpt-5', 'gpt-4.1', 'o3-pro', 'deepseek-flash', ''].some(takesMarks)).toBe(false)
  })
})

describe('a server that refuses them', () => {
  const request = { method: 'POST', body: JSON.stringify({ model: 'gpt-6-luna', input: [user(text('a'), tail)] }) }
  const sent = (send: ReturnType<typeof vi.fn>) =>
    send.mock.calls.map((c) => c[1].body.includes('prompt_cache_breakpoint'))
  it('is asked again without, and no more after that', async () => {
    const send = vi.fn(async (_url: unknown, init?: RequestInit) => {
      if (String(init?.body).includes('prompt_cache_breakpoint'))
        throw new ApiError('Status Code 400', '{"detail":"Unsupported parameter: prompt_cache_breakpoint"}', 400)
      return new Response('ok')
    })
    const fetch = withCacheMarks(send, 'one')
    expect(await (await fetch('https://x', request)).text()).toBe('ok')
    await fetch('https://x', request)
    expect(sent(send)).toEqual([true, false, false])
    // another server has not refused
    const other = vi.fn(async () => new Response('ok'))
    await withCacheMarks(other, 'two')('https://x', request)
    expect(sent(other)).toEqual([true])
  })
  it('gets them in the messages of Chat Completions too, and an older model none', async () => {
    const send = vi.fn(async () => new Response('ok'))
    const fetch = withCacheMarks(send, 'four')
    const messages = [{ role: 'user', content: 'a' }]
    await fetch('https://x', { method: 'POST', body: JSON.stringify({ model: 'gpt-6-luna', messages }) })
    await fetch('https://x', { method: 'POST', body: JSON.stringify({ model: 'gpt-5.5', messages }) })
    expect(sent(send)).toEqual([true, false])
  })
  it('of another mistake is not asked twice', async () => {
    const send = vi.fn().mockRejectedValue(new ApiError('Status Code 400', 'bad picture', 400))
    await expect(withCacheMarks(send, 'three')('https://x', request)).rejects.toThrow('400')
    expect(send).toHaveBeenCalledTimes(1)
  })
})
