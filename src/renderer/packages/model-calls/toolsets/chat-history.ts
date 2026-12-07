import { type CompactedHistory, readHistory, searchHistory } from '@shared/chat-history'
import { type ToolSet, tool } from 'ai'
import { z } from 'zod'

/** What the model may look up of the user's conversations ('off' gives no tools) */
export type ChatMemoryScope = 'off' | 'chat' | 'all'

/**
 * Tools over what the model cannot see. The user always has the whole conversation on screen; the
 * model gets a summary or only the latest messages, so that its context stays small. When the user
 * says "do you remember…", it looks the original messages up instead of guessing:
 *  - `hidden`: messages of this chat that compaction or the context limit left out of the context;
 *  - scope 'all': also the user's other chats.
 */
export function getChatMemoryToolSet(options: {
  hidden: CompactedHistory | null
  scope: ChatMemoryScope
  currentChatId?: string
}) {
  const { hidden, scope, currentChatId } = options
  let description = ''
  const tools: ToolSet = {}
  if (scope === 'off') return { description, tools }

  if (hidden) {
    description += `

## Earlier conversation
Part of this conversation (messages #1–#${hidden.last}) is no longer in your context: it was compacted into a summary or is older than the context limit. The original messages are still available. When the user refers to something earlier that you don't have in enough detail (exact numbers, code, names, wording, a file's content discussed earlier), look it up with search_chat_history and read_chat_history instead of guessing or asking the user to repeat. References like [#42] in a summary are message numbers.`

    tools.search_chat_history = tool({
      description: `Search the earlier part of this conversation that is no longer in your context (messages up to #${hidden.last}) by keywords. Returns message numbers with snippets; then read the messages with read_chat_history.`,
      inputSchema: z.object({
        query: z.string().describe('Keywords, in the language the conversation used'),
        limit: z.number().int().min(1).max(20).optional().describe('Maximum number of hits, default 8'),
      }),
      execute: ({ query, limit }: { query: string; limit?: number }) => {
        const results = searchHistory(hidden, query, limit ?? 8)
        if (results.length === 0) {
          return { results, note: 'Nothing found. Try other words or word forms, or read messages by number.' }
        }
        return { results }
      },
    })
    tools.read_chat_history = tool({
      description: `Read messages of the earlier part of this conversation in full, by number (up to #${hidden.last}). At most 20 messages per call; a long message can be continued with offset.`,
      inputSchema: z.object({
        from: z.number().int().min(1).describe('First message number'),
        to: z.number().int().min(1).optional().describe('Last message number, default: same as from'),
        offset: z.number().int().min(0).optional().describe('Character offset, to continue one long message'),
      }),
      execute: ({ from, to, offset }: { from: number; to?: number; offset?: number }) =>
        readHistory(hidden, from, to ?? from, offset ?? 0),
    })
  }

  if (scope === 'all') {
    description += `

## Other conversations
The user allows you to search their other chats. When they ask "do you remember we discussed…", say they talked about something before, or refer to another conversation, use search_other_chats and then read_other_chat. Do not search other chats on your own for questions that do not point to them. What you read there is the user's private conversation: use it only for the question at hand.`

    tools.search_other_chats = tool({
      description:
        "Search the user's other chats (not this one) by keywords. Returns the chat title and id, the message number (#n), the date and a snippet for each hit; then read around a hit with read_other_chat.",
      inputSchema: z.object({
        query: z.string().describe('Keywords, in the language the conversation used'),
        limit: z.number().int().min(1).max(20).optional().describe('Maximum number of hits, default 8'),
      }),
      execute: async ({ query, limit }: { query: string; limit?: number }) => {
        // loaded on first use: the index needs the chat storage, which a plain tool list does not
        const { searchOtherChats } = await import('@/packages/chat-memory')
        const { results, chats } = await searchOtherChats(query, limit ?? 8, currentChatId)
        if (results.length === 0) {
          return {
            results,
            note: `Nothing found in ${chats} other chats. Try other words or word forms, or fewer words.`,
          }
        }
        return { results }
      },
    })
    tools.read_other_chat = tool({
      description:
        'Read messages of another chat in full, by chat id (from search_other_chats) and message numbers. At most 20 messages per call; a long message can be continued with offset.',
      inputSchema: z.object({
        chat: z.string().describe('The chat id from a search_other_chats hit'),
        from: z.number().int().min(1).describe('First message number'),
        to: z.number().int().min(1).optional().describe('Last message number, default: same as from'),
        offset: z.number().int().min(0).optional().describe('Character offset, to continue one long message'),
      }),
      execute: async ({ chat, from, to, offset }: { chat: string; from: number; to?: number; offset?: number }) => {
        if (chat === currentChatId) return 'This is the current chat; use read_chat_history for its earlier part.'
        const { readOtherChat } = await import('@/packages/chat-memory')
        const other = await readOtherChat(chat)
        if (!other) return 'No such chat. Use the chat id from a search_other_chats hit.'
        return `Chat "${other.name}"\n\n${readHistory(other.history, from, to ?? from, offset ?? 0)}`
      },
    })
  }

  return { description, tools }
}
