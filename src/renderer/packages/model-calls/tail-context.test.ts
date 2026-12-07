import type { Message } from '@shared/types'
import { describe, expect, it } from 'vitest'
import { buildTailBlock, EPHEMERAL_TOOL_RESULTS_NOTE, injectTailContext, TAIL_SEPARATOR } from './tail-context'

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
  it('includes metadata, instructions and the ephemeral note only when relevant', () => {
    const now = new Date('2026-11-29T10:00:00Z')
    expect(buildTailBlock({ modelId: 'qwen', includeMetadata: true, now })).toBe(
      'Current model: qwen\n\nCurrent date: 2026-11-29'
    )
    expect(buildTailBlock({ modelId: 'qwen', includeMetadata: false, instructions: '  ' })).toBe('')
    // tools without instructions (e.g. MCP only) still get the note
    expect(buildTailBlock({ modelId: 'qwen', includeMetadata: false, ephemeralToolResults: true })).toBe(
      EPHEMERAL_TOOL_RESULTS_NOTE
    )
    const withTools = buildTailBlock({
      modelId: 'qwen',
      includeMetadata: false,
      instructions: '## web_search\nUse it.',
      ephemeralToolResults: true,
    })
    expect(withTools).toBe(`## web_search\nUse it.\n\n${EPHEMERAL_TOOL_RESULTS_NOTE}`)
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
      modelId: 'm',
      includeMetadata: false,
      instructions: 'TOOLS',
      answerNotes: '  Be brief.  ',
    })
    expect(block).toBe('TOOLS\n\n## How to answer this message\nBe brief.')
    expect(buildTailBlock({ modelId: 'm', includeMetadata: false, answerNotes: '   ' })).toBe('')
  })
})
