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
Read the content of a specific URL — typically one the user shared or that a prior search returned. Returns Markdown; long pages are returned in parts: pass 'offset' (the 'nextOffset' of the previous call) to continue. Only public sites can be read. If a page fails or is empty, try another source instead of retrying.
`

export function getToolSetDescription(options: { includeParseLink: boolean }) {
  return options.includeParseLink ? `${webSearchDescription}${parseLinkDescription}` : webSearchDescription
}

export const webSearchTool = tool({
  description:
    'Search the web for information. Use it when fresh, real-time, or source-specific data would improve the answer (current events, recent releases, live data, facts you are unsure about). For questions you can answer confidently from your own knowledge, answer directly instead. Use short, concise queries (English preferred).',
  inputSchema: z.object({
    query: z.string().describe('the search query'),
  }),
  execute: async (input: { query: string }, { abortSignal }: { abortSignal?: AbortSignal }) => {
    return await webSearchExecutor({ query: input.query }, { abortSignal })
  },
})

const DEFAULT_PARSE_LINK_MAX_CHARS = 12_000

export const parseLinkTool = tool({
  description:
    'Parses the readable content of a web page. Use this when you need detailed information from a specific URL — typically one the user shared or that was returned by a prior search.',
  inputSchema: z.object({
    url: z.string().url().describe('The URL to parse. Always include the schema, e.g. https://example.com'),
    maxLength: z
      .number()
      .int()
      .min(500)
      .max(50_000)
      .optional()
      .describe('Optional maximum number of characters to return from the parsed content.'),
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
    const normalizedMaxLength = Math.min(Math.max(maxLength, 500), 50_000)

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
      content: part,
      originalLength: result.content.length,
      truncated: end < result.content.length,
      ...(end < result.content.length ? { nextOffset: end } : {}),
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
