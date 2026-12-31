import { describe, expect, it } from 'vitest'
import type { Message, SessionThread } from '../types'
import {
  estimateRequestOverhead,
  expectedOverhead,
  KNOWN_SETUPS_MAX,
  type RequestSetup,
  rememberOverhead,
  requestOverheadOf,
  requestSetupKey,
} from './request-overhead'

const answer = (id: string, requestOverhead?: number): Message => ({
  id,
  role: 'assistant',
  contentParts: [{ type: 'text', text: id }],
  ...(requestOverhead === undefined ? {} : { requestOverhead }),
})
const thread = (messages: Message[]) => ({ id: 't', name: 't', messages, createdAt: 1 }) as SessionThread

describe('requestOverheadOf', () => {
  it('is that of the newest answer, once: a long chat has no more of it than a short one', () => {
    expect(requestOverheadOf({ messages: [answer('a', 900), answer('b', 1200), answer('c')] })).toBe(1200)
  })

  it('goes down again when the tools were switched off', () => {
    expect(requestOverheadOf({ messages: [answer('a', 9000), answer('b', 0)] })).toBe(0)
  })

  it('is that of the chapter before for a chapter without an answer, and nothing for a new chat', () => {
    expect(requestOverheadOf({ messages: [], threads: [thread([answer('a', 5)]), thread([answer('b', 700)])] })).toBe(
      700
    )
    expect(requestOverheadOf({ messages: [] })).toBe(0)
    expect(requestOverheadOf(null)).toBe(0)
  })
})

describe('estimateRequestOverhead', () => {
  it('counts the standing tail and the descriptions of the tools', () => {
    expect(estimateRequestOverhead('', [])).toBe(0)
    expect(estimateRequestOverhead('x'.repeat(400), [])).toBe(100)
    expect(estimateRequestOverhead('x'.repeat(400), [{ name: 'a', description: 'y'.repeat(400) }])).toBeGreaterThan(200)
  })
})

const setup = (over: Partial<RequestSetup> = {}): RequestSetup => ({
  modelUsesTools: true,
  webBrowsing: false,
  knowledgeBases: 0,
  zimBooks: 0,
  settings: { mcp: { enabledBuiltinServers: ['core', 'files'], servers: [{ id: 'mine', enabled: true }] } },
  ...over,
})

describe('requestSetupKey', () => {
  it('is the same for the same setup, however it is written, and another for what changes the tools', () => {
    const key = requestSetupKey(setup())
    const reordered = { mcp: { enabledBuiltinServers: ['files', 'core'], servers: [{ id: 'mine', enabled: true }] } }
    expect(requestSetupKey(setup({ settings: reordered }))).toBe(key)
    expect(requestSetupKey(setup({ webBrowsing: true }))).not.toBe(key)
    expect(requestSetupKey(setup({ modelUsesTools: false }))).not.toBe(key)
    expect(requestSetupKey(setup({ chatServers: ['core'] }))).not.toBe(key)
  })
})

describe('expectedOverhead', () => {
  it('is known for a new chat from any chat with the same setup', () => {
    expect(expectedOverhead(null, 'a', { a: 1900 })).toBe(1900)
    expect(expectedOverhead(null, 'b', { a: 1900 })).toBe(0)
  })

  it('follows a switch at once when that setup is known, and keeps the last size when it is not', () => {
    const chat = { messages: [{ ...answer('x', 2500), requestSetup: 'a' }] }
    expect(expectedOverhead(chat, 'a', { a: 1900 })).toBe(2500)
    expect(expectedOverhead(chat, 'b', { b: 4000 })).toBe(4000)
    expect(expectedOverhead(chat, 'c', { b: 4000 })).toBe(2500)
  })

  it('remembers the last setups only', () => {
    let known: Record<string, number> = {}
    for (let i = 0; i < KNOWN_SETUPS_MAX + 5; i++) known = rememberOverhead(known, `k${i}`, i)
    expect(Object.keys(known)).toHaveLength(KNOWN_SETUPS_MAX)
    expect(known.k0).toBeUndefined()
    expect(rememberOverhead(known, 'k24', 24)).toBe(known)
  })
})
