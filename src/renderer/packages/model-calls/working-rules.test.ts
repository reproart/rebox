import type { Message } from '@shared/types'
import { describe, expect, it } from 'vitest'
import { applyWorkingRules, isLegacyDefaultPrompt, WORKING_RULES } from './working-rules'

const msg = (role: Message['role'], text: string, id = role): Message => ({
  id,
  role,
  contentParts: [{ type: 'text', text }],
})
const text = (m: Message) => (m.contentParts[0] as { text: string }).text

describe('applyWorkingRules', () => {
  const user = msg('user', 'hi')

  it('puts the rules first and keeps the user prompt after them', () => {
    const out = applyWorkingRules([msg('system', 'Answer like a pirate.'), user], true)
    expect(out).toHaveLength(2)
    expect(text(out[0])).toBe(`${WORKING_RULES}\n\n# Instructions from the user\nAnswer like a pirate.`)
    expect(out[1]).toBe(user)
  })

  it('drops the old default prompt, and adds a system message when there is none', () => {
    expect(applyWorkingRules([msg('system', 'You are a helpful assistant.'), user], true).map(text)).toEqual([
      WORKING_RULES,
      'hi',
    ])
    expect(applyWorkingRules([user], true).map((m) => m.role)).toEqual(['system', 'user'])
  })

  it('when off, sends only the user prompt, without the old default', () => {
    const own = [msg('system', 'Be brief.'), user]
    expect(applyWorkingRules(own, false).map(text)).toEqual(['Be brief.', 'hi'])
    expect(applyWorkingRules([msg('system', 'You are a helpful assistant.'), user], false)).toEqual([user])
  })

  it('does not change the session messages', () => {
    const system = msg('system', 'Be brief.')
    applyWorkingRules([system, user], true)
    expect(text(system)).toBe('Be brief.')
  })

  it('recognizes the legacy prompt only exactly', () => {
    expect(isLegacyDefaultPrompt(' You are a helpful assistant. ')).toBe(true)
    expect(isLegacyDefaultPrompt('You are a helpful assistant who speaks French.')).toBe(false)
    expect(isLegacyDefaultPrompt(undefined)).toBe(false)
  })
})
