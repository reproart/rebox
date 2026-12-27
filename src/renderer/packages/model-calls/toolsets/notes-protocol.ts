import {
  NOTES_PROTOCOL_SYSTEM,
  PROTOCOL_READ,
  PROTOCOL_READ_DESCRIPTION,
  PROTOCOL_READ_PARAMETERS,
  PROTOCOL_SEARCH,
  PROTOCOL_SEARCH_DESCRIPTION,
  PROTOCOL_SEARCH_PARAMETERS,
} from '@shared/notes-protocol'
import { jsonSchema, tool } from 'ai'

/**
 * The shared-notes protocol (shared/notes-protocol.ts) as the model's tools: search_notes and read_note over the notes
 * folder, with the protocol's system block, word for word as a "notes" adapter is trained with them. The schemas go as
 * the protocol writes them (not rebuilt from zod), and a result goes back as the JSON text the main process wrote.
 * Read-only: the app's own notes and writing notes are left to the usual notes tools, which this replaces.
 */
export function getNotesProtocolToolSet(call: (name: string, args: unknown) => Promise<string>) {
  return {
    description: `\n\n${NOTES_PROTOCOL_SYSTEM}`,
    tools: {
      [PROTOCOL_SEARCH]: tool({
        description: PROTOCOL_SEARCH_DESCRIPTION,
        inputSchema: jsonSchema<Record<string, unknown>>(PROTOCOL_SEARCH_PARAMETERS as never),
        execute: async (args: Record<string, unknown>) => call(PROTOCOL_SEARCH, args),
      }),
      [PROTOCOL_READ]: tool({
        description: PROTOCOL_READ_DESCRIPTION,
        inputSchema: jsonSchema<{ id: string }>(PROTOCOL_READ_PARAMETERS as never),
        execute: async (args: { id: string }) => call(PROTOCOL_READ, args),
      }),
    },
  }
}
