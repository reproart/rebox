import { ChatboxAIAPIError } from '@shared/models/errors'
import { tool } from 'ai'
import z from 'zod'
import { getParseLinkProvider, isLocalPageReaderActive, webSearchExecutor } from '@/packages/web-search'
import { readPageLocally } from '@/packages/web-search/local-reader'
import * as settingActions from '@/stores/settingActions'

const webSearchDescription = `
Use web_search to search the web when doing so would genuinely improve your answer.

## web_search
Search the web when the question benefits from fresh, real-time, or source-specific information — e.g. current events, recent releases, live data, or facts you aren't confident about. For questions you can already answer well from your own knowledge, answer directly. Use short, concise queries (English preferred).
`

const parseLinkDescription = `
## parse_link
Read the content of a specific URL — typically one the user shared or that a prior search returned. Returns Markdown; long pages are returned in parts: pass 'offset' (the 'nextOffset' of the previous call) to continue. 'originalLength' is the length of the whole page: when you have read only a part, say so. Only public sites can be read. If a page fails or is empty, try another source instead of retrying.
`

export function getToolSetDescription(options: { includeParseLink: boolean }) {
  return options.includeParseLink ? `${webSearchDescription}${parseLinkDescription}` : webSearchDescription
}

export const webSearchTool = tool({
  description: 'Search the web for information.',
  inputSchema: z.object({
    query: z.string().describe('the search query'),
  }),
  execute: async (input: { query: string }, { abortSignal }: { abortSignal?: AbortSignal }) => {
    return await webSearchExecutor({ query: input.query }, { abortSignal })
  },
})

const DEFAULT_PARSE_LINK_MAX_CHARS = 12_000
/** A part must reach the model whole: a result over IN_TURN_MAX_CHARS (40 000) is cut in the middle */
const MAX_PARSE_LINK_CHARS = 36_000

export const parseLinkTool = tool({
  description: 'Read the content of a web page by its URL.',
  inputSchema: z.object({
    url: z.string().url().describe('The URL to parse. Always include the schema, e.g. https://example.com'),
    maxLength: z
      .number()
      .int()
      .min(500)
      .optional()
      .describe(
        `Optional maximum number of characters to return, default ${DEFAULT_PARSE_LINK_MAX_CHARS}, at most ${MAX_PARSE_LINK_CHARS}.`
      ),
    offset: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Character position to start from, to continue a long page (use nextOffset of the previous result).'),
  }),
  execute: async (
    input: { url: string; maxLength?: number; offset?: number },
    { abortSignal }: { abortSignal?: AbortSignal }
  ) => {
    const maxLength = input.maxLength ?? DEFAULT_PARSE_LINK_MAX_CHARS
    const normalizedMaxLength = Math.min(Math.max(maxLength, 500), MAX_PARSE_LINK_CHARS)

    const searchProvider = settingActions.getExtensionSettings().webSearch.provider

    let result: Awaited<ReturnType<typeof readPageLocally>> | null
    if (isLocalPageReaderActive()) {
      // Rebox: read in the main process, no third-party service involved
      result = await readPageLocally(input.url, abortSignal)
    } else {
      // Third-party provider path (Tavily, DeepSeek). Throws if API key missing or extraction fails.
      const provider = getParseLinkProvider()
      if (!provider) {
        const technical = `parse_link is not supported by the configured search provider "${searchProvider}"`
        throw ChatboxAIAPIError.fromCodeName(technical, 'parse_link_not_supported') ?? new Error(technical)
      }
      result = await provider.parseLink(input.url, abortSignal)
      if (!result) {
        const technical = `parse_link returned no result for URL ${input.url} (provider: ${searchProvider})`
        throw ChatboxAIAPIError.fromCodeName(technical, 'parse_link_failed') ?? new Error(technical)
      }
    }
    const offset = Math.min(input.offset ?? 0, result.content.length)
    const end = offset + normalizedMaxLength
    const part = result.content.slice(offset, end)
    return {
      url: result.url,
      title: result.title,
      // before the text: what is said of it must not be lost when the result is shortened
      originalLength: result.content.length,
      offset,
      truncated: end < result.content.length,
      ...(end < result.content.length ? { nextOffset: end } : {}),
      content: part,
    }
  },
})

export default {
  description: getToolSetDescription({ includeParseLink: true }),
  tools: {
    web_search: webSearchTool,
    parse_link: parseLinkTool,
  },
}
