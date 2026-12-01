import { type CompactedHistory, readHistory, searchHistory } from '@shared/chat-history'
import { tool } from 'ai'
import { z } from 'zod'

/**
 * Tools over the part of the conversation that compaction took out of the context: the model sees
 * only a summary of it, but can search and read the original messages by their chat numbers.
 */
export function getChatHistoryToolSet(history: CompactedHistory) {
  const description = `

## Earlier conversation
The beginning of this conversation (messages #1–#${history.last}) was compacted: your context has only a summary of it, but the original messages are still available. When the user refers to something earlier that the summary doesn't give in enough detail (exact numbers, code, names, wording, a file's content discussed earlier), look it up with search_chat_history and read_chat_history instead of guessing or asking the user to repeat. References like [#42] in the summary are message numbers.`

  const tools = {
    search_chat_history: tool({
      description: `Search the compacted earlier part of this conversation (messages #1–#${history.last}) by keywords. Returns message numbers with snippets; then read the messages with read_chat_history.`,
      inputSchema: z.object({
        query: z.string().describe('Keywords, in the language the conversation used'),
        limit: z.number().int().min(1).max(20).optional().describe('Maximum number of hits, default 8'),
      }),
      execute: ({ query, limit }: { query: string; limit?: number }) => {
        const results = searchHistory(history, query, limit ?? 8)
        if (results.length === 0) {
          return { results, note: 'Nothing found. Try other words or word forms, or read messages by number.' }
        }
        return { results }
      },
    }),
    read_chat_history: tool({
      description: `Read messages of the compacted earlier part of this conversation in full, by number (#1–#${history.last}). At most 20 messages per call; a long message can be continued with offset.`,
      inputSchema: z.object({
        from: z.number().int().min(1).describe('First message number'),
        to: z.number().int().min(1).optional().describe('Last message number, default: same as from'),
        offset: z.number().int().min(0).optional().describe('Character offset, to continue one long message'),
      }),
      execute: ({ from, to, offset }: { from: number; to?: number; offset?: number }) =>
        readHistory(history, from, to ?? from, offset ?? 0),
    }),
  }
  return { description, tools }
}
