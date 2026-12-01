import type { MessageContentParts } from '@shared/types'
import { describe, expect, it } from 'vitest'
import { endedWithoutAnswer } from './answer-nudge'

const reasoning = { type: 'reasoning' as const, text: 'Let me run a script to verify.' }
const tool = (state: 'result' | 'call' = 'result') =>
  ({
    type: 'tool-call' as const,
    state,
    toolCallId: 't',
    toolName: 'run_script',
    args: {},
  }) as MessageContentParts[number]
const text = (t: string) => ({ type: 'text' as const, text: t })

describe('endedWithoutAnswer', () => {
  it('catches a reply that is only reasoning, or ends with reasoning after its tools', () => {
    expect(endedWithoutAnswer([reasoning], 'stop')).toBe(true)
    expect(endedWithoutAnswer([reasoning], 'length')).toBe(true)
    expect(endedWithoutAnswer([text('Checking.'), tool(), reasoning], 'stop')).toBe(true)
    expect(endedWithoutAnswer([text('<think>hmm</think>  ')], 'stop')).toBe(true)
  })

  it('leaves answers, running tools, step limits and errors alone', () => {
    expect(endedWithoutAnswer([reasoning, text('Sunday.')], 'stop')).toBe(false)
    expect(endedWithoutAnswer([tool(), text('Done.')], 'stop')).toBe(false)
    expect(endedWithoutAnswer([tool('call')], 'stop')).toBe(false)
    expect(endedWithoutAnswer([reasoning, tool()], 'tool-calls')).toBe(false)
    expect(endedWithoutAnswer([], 'error')).toBe(false)
    expect(endedWithoutAnswer([{ type: 'image', storageKey: 'k' }], 'stop')).toBe(false)
  })
})
