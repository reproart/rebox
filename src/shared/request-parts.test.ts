import { describe, expect, it } from 'vitest'
import { requestParts, TAIL_MARKER } from './request-parts'

const tools = [{ name: 'calculate', description: 'Run JavaScript', inputSchema: { type: 'object' } }]
const tail = (text: string) => ({ type: 'text', text: TAIL_MARKER + text })

describe('requestParts', () => {
  it('are in the order of the request, each with its place', () => {
    const parts = requestParts({
      tools,
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: 'first' },
        { role: 'assistant', content: [{ type: 'tool-call', toolName: 'calculate', input: { code: '1+1' } }] },
        { role: 'tool', content: [{ type: 'tool-result', output: { type: 'json', value: { result: 2 } } }] },
        { role: 'assistant', content: 'It is 2.' },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'look' },
            { type: 'image', image: 'AAAA'.repeat(1000), mediaType: 'image/png' },
            tail('Current date and time: now'),
          ],
        },
      ],
    })
    expect(parts.map((p) => [p.place, p.kind, p.count])).toEqual([
      ['start', 'tools', 1],
      ['start', 'system', 1],
      ['history', 'messages', 2],
      ['message', 'user', 1],
      ['tail', 'user', 1],
    ])
    const [t, system, history, message, end] = parts.map((p) => p.text)
    expect(t).toBe('- calculate: Run JavaScript')
    expect(system).toBe('Be brief.')
    expect(history).toContain('→ calculate(')
    expect(history).toContain('"result": 2')
    // pictures are named and not shown
    expect(message).toBe('look\n[image: image/png]')
    expect(end).toContain('Current date')
    expect(parts.slice(0, 4).some((p) => p.text.includes('Current date'))).toBe(false)
  })

  it('a first message alone, and an answer that is carried on', () => {
    expect(requestParts({ tools: [], messages: [{ role: 'user', content: 'hi' }] }).map((p) => p.place)).toEqual([
      'message',
    ])
    const parts = requestParts({
      tools: [],
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'hi' }, tail('rules')] },
        { role: 'assistant', content: 'so far' },
      ],
    })
    expect(parts.map((p) => [p.place, p.kind])).toEqual([
      ['message', 'user'],
      ['tail', 'user'],
      ['message', 'steps'],
    ])
  })
})
