import { NOTES_PROTOCOL_SYSTEM, PROTOCOL_SEARCH_PARAMETERS } from '@shared/notes-protocol'
import { describe, expect, it, vi } from 'vitest'
import { getNotesProtocolToolSet } from './notes-protocol'

// biome-ignore lint/suspicious/noExplicitAny: the tool's execute signature is generic
const run = (t: any, input: unknown) => t.execute(input, { toolCallId: 't', messages: [] })

describe('the shared-notes protocol as the model’s tools', () => {
  it('offers exactly its two tools, its block word for word, and its own JSON schema', () => {
    const set = getNotesProtocolToolSet(async () => '{}')
    expect(Object.keys(set.tools)).toEqual(['search_notes', 'read_note'])
    expect(set.description).toBe(`\n\n${NOTES_PROTOCOL_SYSTEM}`)
    // biome-ignore lint/suspicious/noExplicitAny: the schema object of the ai package
    expect((set.tools.search_notes.inputSchema as any).jsonSchema).toEqual(PROTOCOL_SEARCH_PARAMETERS)
  })

  it('hands each call to the main process and gives back its JSON text as it is', async () => {
    const call = vi.fn(async (name: string) => `{"results": [], "tool": "${name}"}`)
    const set = getNotesProtocolToolSet(call)
    expect(await run(set.tools.search_notes, { query: 'страховка', tags: ['#дом'] })).toBe(
      '{"results": [], "tool": "search_notes"}'
    )
    expect(call).toHaveBeenCalledWith('search_notes', { query: 'страховка', tags: ['#дом'] })
    await run(set.tools.read_note, { id: 'Дом/Страховка.md' })
    expect(call).toHaveBeenLastCalledWith('read_note', { id: 'Дом/Страховка.md' })
  })
})
