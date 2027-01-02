import { IN_TURN_MAX_CHARS, toolResultText } from '@shared/context/tool-history'
import { ChatboxAIAPIError } from '@shared/models/errors'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const getLicenseKeyMock = vi.fn()
const getExtensionSettingsMock = vi.fn()
const parseUserLinkProMock = vi.fn()
const getStoreBlobMock = vi.fn()
const getParseLinkProviderMock = vi.fn()
const webSearchExecutorMock = vi.fn()
const isLocalPageReaderActiveMock = vi.fn()
const readPageLocallyMock = vi.fn()

vi.mock('@/stores/settingActions', () => ({
  getLicenseKey: () => getLicenseKeyMock(),
  getExtensionSettings: () => getExtensionSettingsMock(),
}))

vi.mock('@/packages/remote', () => ({
  parseUserLinkPro: (...args: unknown[]) => parseUserLinkProMock(...args),
}))

vi.mock('@/platform', () => ({
  default: {
    getStoreBlob: (...args: unknown[]) => getStoreBlobMock(...args),
  },
}))

vi.mock('@/packages/web-search', () => ({
  getParseLinkProvider: () => getParseLinkProviderMock(),
  isLocalPageReaderActive: () => isLocalPageReaderActiveMock(),
  webSearchExecutor: (...args: unknown[]) => webSearchExecutorMock(...args),
}))

vi.mock('@/packages/web-search/local-reader', () => ({
  readPageLocally: (...args: unknown[]) => readPageLocallyMock(...args),
}))

// Import after mocks are registered
import { parseLinkTool } from '@/packages/model-calls/toolsets/web-search'

type ParseLinkInput = { url: string; maxLength?: number; offset?: number }

type ParseLinkToolLike = {
  execute: (
    input: ParseLinkInput,
    context: { abortSignal?: AbortSignal }
  ) => Promise<{
    url: string
    title: string
    content: string
    originalLength: number
    truncated: boolean
    nextOffset?: number
  }>
}

async function execParseLink(input: ParseLinkInput, abortSignal?: AbortSignal) {
  // The `tool()` wrapper from `ai` exposes `execute` directly on the returned object.
  return await (parseLinkTool as unknown as ParseLinkToolLike).execute(input, { abortSignal })
}

describe('parseLinkTool', () => {
  beforeEach(() => {
    getLicenseKeyMock.mockReset()
    getExtensionSettingsMock.mockReset()
    parseUserLinkProMock.mockReset()
    getStoreBlobMock.mockReset()
    getParseLinkProviderMock.mockReset()
    isLocalPageReaderActiveMock.mockReset().mockReturnValue(false)
    readPageLocallyMock.mockReset()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  describe('third-party provider (e.g. Tavily)', () => {
    beforeEach(() => {
      getExtensionSettingsMock.mockReturnValue({ webSearch: { provider: 'tavily' } })
    })

    it('routes to provider.parseLink and forwards abortSignal', async () => {
      const parseLinkMock = vi.fn().mockResolvedValue({
        url: 'https://example.com',
        title: 'Tavily Title',
        content: 'Extracted page content.',
      })
      getParseLinkProviderMock.mockReturnValue({ parseLink: parseLinkMock })
      const controller = new AbortController()

      const result = await execParseLink({ url: 'https://example.com' }, controller.signal)

      expect(parseLinkMock).toHaveBeenCalledWith('https://example.com', controller.signal)
      expect(parseUserLinkProMock).not.toHaveBeenCalled()
      expect(getLicenseKeyMock).not.toHaveBeenCalled()
      expect(result).toEqual({
        url: 'https://example.com',
        title: 'Tavily Title',
        content: 'Extracted page content.',
        originalLength: 'Extracted page content.'.length,
        offset: 0,
        truncated: false,
      })
    })

    it('propagates underlying provider errors (e.g. missing API key)', async () => {
      const apiKeyError = ChatboxAIAPIError.fromCodeName('tavily_api_key_required', 'tavily_api_key_required')
      getParseLinkProviderMock.mockImplementation(() => {
        throw apiKeyError
      })

      await expect(execParseLink({ url: 'https://example.com' })).rejects.toMatchObject({
        detail: { name: 'tavily_api_key_required' },
      })
    })

    it('throws parse_link_not_supported when no provider has the capability', async () => {
      getParseLinkProviderMock.mockReturnValue(null)

      await expect(execParseLink({ url: 'https://example.com' })).rejects.toMatchObject({
        detail: { name: 'parse_link_not_supported' },
      })
    })

    it('throws parse_link_failed when provider returns null', async () => {
      getParseLinkProviderMock.mockReturnValue({ parseLink: vi.fn().mockResolvedValue(null) })

      await expect(execParseLink({ url: 'https://example.com' })).rejects.toMatchObject({
        detail: { name: 'parse_link_failed' },
      })
    })

    it('truncates third-party result to maxLength', async () => {
      const longContent = 'b'.repeat(15_000)
      getParseLinkProviderMock.mockReturnValue({
        parseLink: vi.fn().mockResolvedValue({
          url: 'https://example.com',
          title: 't',
          content: longContent,
        }),
      })

      const result = await execParseLink({ url: 'https://example.com', maxLength: 5_000 })

      expect(result.content.length).toBe(5_000)
      expect(result.originalLength).toBe(15_000)
      expect(result.truncated).toBe(true)
    })

    it('gives at most what reaches the model whole, and where to go on', async () => {
      getParseLinkProviderMock.mockReturnValue({
        parseLink: vi
          .fn()
          .mockResolvedValue({ url: 'https://example.com', title: 't', content: 'line\n'.repeat(30_000) }),
      })

      const result = await execParseLink({ url: 'https://example.com', maxLength: 50_000, offset: 12_000 })

      expect(result).toMatchObject({ offset: 12_000, nextOffset: 48_000, originalLength: 150_000, truncated: true })
      expect(toolResultText(result).length).toBeLessThan(IN_TURN_MAX_CHARS)
    })
  })
  describe('local page reader (any search provider)', () => {
    beforeEach(() => {
      getExtensionSettingsMock.mockReturnValue({ webSearch: { provider: 'brave' } })
      isLocalPageReaderActiveMock.mockReturnValue(true)
    })

    it('reads in this app and never asks a provider', async () => {
      readPageLocallyMock.mockResolvedValue({ url: 'https://example.com/a', title: 'T', content: 'Local text' })
      const controller = new AbortController()

      const result = await execParseLink({ url: 'https://example.com/a' }, controller.signal)

      expect(readPageLocallyMock).toHaveBeenCalledWith('https://example.com/a', controller.signal)
      expect(getParseLinkProviderMock).not.toHaveBeenCalled()
      expect(result).toEqual({
        url: 'https://example.com/a',
        title: 'T',
        content: 'Local text',
        originalLength: 10,
        offset: 0,
        truncated: false,
      })
    })

    it('returns a long page in parts and says where to continue', async () => {
      const content = 'a'.repeat(1_200) + 'b'.repeat(1_200)
      readPageLocallyMock.mockResolvedValue({ url: 'https://example.com', title: 'T', content })

      const first = await execParseLink({ url: 'https://example.com', maxLength: 1_200 })
      expect(first.content).toBe('a'.repeat(1_200))
      expect(first.truncated).toBe(true)
      expect(first.nextOffset).toBe(1_200)

      const second = await execParseLink({ url: 'https://example.com', maxLength: 1_200, offset: first.nextOffset })
      expect(second.content).toBe('b'.repeat(1_200))
      expect(second.truncated).toBe(false)
      expect(second.nextOffset).toBeUndefined()
    })

    it('passes the reader error to the model', async () => {
      readPageLocallyMock.mockRejectedValue(new Error('HTTP 403 from https://example.com/'))
      await expect(execParseLink({ url: 'https://example.com' })).rejects.toThrow('HTTP 403')
    })
  })
})
