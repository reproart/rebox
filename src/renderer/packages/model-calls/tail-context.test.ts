import type { Message } from '@shared/types'
import { describe, expect, it } from 'vitest'
import {
  buildTailBlock,
  EPHEMERAL_TOOL_RESULTS_NOTE,
  formatNow,
  injectTailContext,
  TAIL_SEPARATOR,
} from './tail-context'

const sys: Message = { id: 's', role: 'system', contentParts: [{ type: 'text', text: 'You are helpful.' }] }
const u1: Message = { id: 'u1', role: 'user', contentParts: [{ type: 'text', text: 'first' }] }
const a1: Message = { id: 'a1', role: 'assistant', contentParts: [{ type: 'text', text: 'answer' }] }
const u2: Message = {
  id: 'u2',
  role: 'user',
  contentParts: [
    { type: 'text', text: 'what is this?' },
    { type: 'image', storageKey: 'picture:1' },
  ],
}

describe('buildTailBlock', () => {
  it('includes the date and time, instructions and the ephemeral note only when relevant', () => {
    const now = new Date('2026-11-29T10:00:00Z')
    expect(buildTailBlock({ includeMetadata: true, now, timeZone: 'UTC' })).toBe(
      'Current date and time: Sunday, 2026-11-29 10:00 (UTC)'
    )
    expect(buildTailBlock({ includeMetadata: false, instructions: '  ' })).toBe('')
    // tools without instructions (e.g. MCP only) still get the note
    expect(buildTailBlock({ includeMetadata: false, ephemeralToolResults: true })).toBe(EPHEMERAL_TOOL_RESULTS_NOTE)
    const withTools = buildTailBlock({
      includeMetadata: false,
      instructions: '## web_search\nUse it.',
      ephemeralToolResults: true,
    })
    expect(withTools).toBe(`## web_search\nUse it.\n\n${EPHEMERAL_TOOL_RESULTS_NOTE}`)
  })

  it('does not tell the model its own name', () => {
    expect(buildTailBlock({ includeMetadata: true })).not.toMatch(/model/i)
  })
})

describe('formatNow', () => {
  it('gives the weekday, date, 24-hour time and zone, in the zone asked for', () => {
    const now = new Date('2026-12-08T23:30:00Z')
    expect(formatNow(now, 'UTC')).toBe('Tuesday, 2026-12-08 23:30 (UTC)')
    expect(formatNow(now, 'Asia/Tokyo')).toBe('Wednesday, 2026-12-09 08:30 (Asia/Tokyo)')
    expect(formatNow(now, 'America/New_York')).toBe('Tuesday, 2026-12-08 18:30 (America/New_York)')
  })

  it('writes midnight as 00, not 24', () => {
    expect(formatNow(new Date('2026-12-08T00:05:00Z'), 'UTC')).toContain('00:05')
  })
})

describe('injectTailContext', () => {
  it('prepends the block to the newest user message only, keeping images', () => {
    const input = [sys, u1, a1, u2]
    const out = injectTailContext(input, 'BLOCK')
    expect(out[0]).toBe(sys) // system prompt untouched → cached prefix intact
    expect(out[1]).toBe(u1)
    expect(out[2]).toBe(a1)
    expect(out[3].contentParts).toEqual([
      { type: 'text', text: `BLOCK${TAIL_SEPARATOR}` },
      { type: 'text', text: 'what is this?' },
      { type: 'image', storageKey: 'picture:1' },
    ])
    // the stored message is not mutated (it is rendered and saved as is)
    expect(u2.contentParts).toHaveLength(2)
  })

  it('does nothing for an empty block and appends a user message when there is none', () => {
    expect(injectTailContext([sys, u1], '')).toEqual([sys, u1])
    const out = injectTailContext([sys], 'BLOCK')
    expect(out).toHaveLength(2)
    expect(out[1]).toMatchObject({ role: 'user', contentParts: [{ type: 'text', text: 'BLOCK' }] })
  })
})

describe('answer notes', () => {
  it('go into the tail block after the instructions, and only when there are some', () => {
    const block = buildTailBlock({
      includeMetadata: false,
      instructions: 'TOOLS',
      answerNotes: '  Be brief.  ',
    })
    expect(block).toBe('TOOLS\n\n## How to answer this message\nBe brief.')
    expect(buildTailBlock({ includeMetadata: false, answerNotes: '   ' })).toBe('')
  })

  it('tells the model to say aloud what it will need from a long read', () => {
    expect(EPHEMERAL_TOOL_RESULTS_NOTE).toContain('think aloud')
    // reading it again costs time: that is the reason to write the facts down
    expect(EPHEMERAL_TOOL_RESULTS_NOTE).toContain('read_tool_result brings it back, but that costs time')
  })

  it('puts what was found for a message into the block, before the notes on how to answer', () => {
    const block = buildTailBlock({
      includeMetadata: false,
      recall: '## From the user\'s earlier conversations and notes\n- Chat "A" (id: c1, #3): text',
      answerNotes: 'Short.',
    })
    expect(block.indexOf('## From the user')).toBeGreaterThanOrEqual(0)
    expect(block.indexOf('## From the user')).toBeLessThan(block.indexOf('## How to answer this message'))
    expect(buildTailBlock({ includeMetadata: false, recall: '  ' })).toBe('')
  })
})
