import { NEED_WEB_SEARCH_TOOL } from '@shared/web-offer'
import { tool } from 'ai'
import { z } from 'zod'

/**
 * For a chat with web search off, watched by the user: the model says that the answer needs the web, and the chat
 * shows a button that switches the search on and answers again (see shared/web-offer.ts). Nothing is searched here.
 */
export function getWebOfferToolSet() {
  return {
    [NEED_WEB_SEARCH_TOOL]: tool({
      description:
        'Web search is off in this chat. Call this once, before you answer, only when the answer depends on recent or changing facts (news, prices, versions, weather): the user then gets a button that turns the search on.',
      inputSchema: z.object({ query: z.string().describe('What you would search for') }),
      execute: async () =>
        'The button is shown. Now answer from what you know, briefly, and say that it may be out of date.',
    }),
  }
}
