import { createOpenAI } from '@ai-sdk/openai'
import { extractReasoningMiddleware, wrapLanguageModel } from 'ai'
import AbstractAISDKModel from '../../../models/abstract-ai-sdk'
import { fetchRemoteModels } from '../../../models/openai-compatible'
import type { ThinkingFamily } from '../../../models/thinking'
import type { CallChatCompletionOptions } from '../../../models/types'
import { withCacheMarks } from '../../../models/openai-cache'
import { createFetchWithProxy } from '../../../models/utils/fetch-proxy'
import type { ProviderModelInfo } from '../../../types'
import type { ModelDependencies } from '../../../types/adapters'
import { normalizeOpenAIResponsesHostAndPath } from '../../../utils/llm_utils'
import { drawWithChatGPT } from './chatgpt-images'

interface Options {
  apiKey: string
  apiHost: string
  apiPath: string
  model: ProviderModelInfo
  temperature?: number
  topP?: number
  maxOutputTokens?: number
  stream?: boolean
  useProxy?: boolean
  customFetch?: typeof globalThis.fetch
  listModelsFallback?: ProviderModelInfo[]
  /** Skip remote model fetching and use listModelsFallback directly (e.g. OAuth tokens that can't access /models) */
  skipRemoteModelList?: boolean
  /** Force stateless Responses requests so the SDK does not emit item references or persisted response links. */
  forceStatelessResponses?: boolean
}

type FetchFunction = typeof globalThis.fetch

export default class OpenAIResponses extends AbstractAISDKModel {
  public name = 'OpenAI Responses'

  isSupportToolResultMedia() {
    return true
  }

  protected getThinkingFamily(): ThinkingFamily {
    return { kind: 'openai' }
  }

  constructor(
    public options: Options,
    dependencies: ModelDependencies
  ) {
    super(options, dependencies)
    const { apiHost, apiPath } = normalizeOpenAIResponsesHostAndPath(options)
    this.options = { ...options, apiHost, apiPath }
  }

  protected getCallSettings(options: CallChatCompletionOptions) {
    const openaiProviderOptions = {
      ...options.providerOptions?.openai,
      // requests of one chat to one machine, where its cache is
      ...(options.sessionId && this.isOpenAI() ? { promptCacheKey: options.sessionId } : {}),
    }

    return {
      temperature: this.options.temperature,
      topP: this.options.topP,
      maxOutputTokens: this.options.maxOutputTokens,
      stream: this.options.stream,
      providerOptions:
        Object.keys(openaiProviderOptions).length > 0 || this.options.forceStatelessResponses
          ? {
              openai: {
                ...openaiProviderOptions,
                ...(this.options.forceStatelessResponses ? { store: false } : {}),
              },
            }
          : undefined,
    }
  }

  /** OpenAI itself, by a key or an account, and not another server that speaks as it does */
  private isOpenAI(): boolean {
    return !!this.options.forceStatelessResponses || this.options.apiHost.startsWith('https://api.openai.com')
  }

  static isSupportTextEmbedding() {
    return true
  }

  protected getProvider(_options: CallChatCompletionOptions, fetchFunction?: FetchFunction) {
    return createOpenAI({
      apiKey: this.options.apiKey,
      baseURL: this.options.apiHost,
      fetch: fetchFunction || this.options.customFetch,
      headers: this.options.apiHost.includes('openrouter.ai')
        ? {
            'HTTP-Referer': 'https://github.com/reproart/rebox',
            'X-Title': 'Rebox',
          }
        : this.options.apiHost.includes('aihubmix.com')
          ? {
              'APP-Code': 'VAFU9221',
            }
          : undefined,
    })
  }

  protected getChatModel(options: CallChatCompletionOptions) {
    const { apiHost, apiPath } = this.options
    const send: FetchFunction =
      this.options.customFetch ||
      ((_input, init) => createFetchWithProxy(this.options.useProxy, this.dependencies)(`${apiHost}${apiPath}`, init))
    const server = this.options.customFetch ? 'account' : apiHost
    const provider = this.getProvider(options, this.isOpenAI() ? withCacheMarks(send, server) : send)
    return wrapLanguageModel({
      model: provider.responses(this.options.model.modelId),
      middleware: extractReasoningMiddleware({ tagName: 'think' }),
    })
  }

  public listModels() {
    if (this.options.skipRemoteModelList && this.options.listModelsFallback) {
      return Promise.resolve(this.options.listModelsFallback)
    }
    return fetchRemoteModels(
      {
        apiHost: this.options.apiHost,
        apiKey: this.options.apiKey,
        useProxy: this.options.useProxy,
        customFetch: this.options.customFetch,
      },
      this.dependencies
    ).catch((error) => {
      if (this.options.listModelsFallback) {
        console.warn(
          `[OpenAIResponses] Failed to fetch remote models for ${this.options.apiHost}, using fallback.`,
          error
        )
        return this.options.listModelsFallback
      }
      throw error
    })
  }

  protected getImageModel() {
    return null
  }

  public async paint(
    params: { prompt: string; images?: { imageUrl: string }[]; num: number; aspectRatio?: string },
    signal?: AbortSignal,
    callback?: (picBase64: string) => void | Promise<void>
  ): Promise<string[]> {
    const { customFetch, forceStatelessResponses } = this.options
    // only an account signed in with ChatGPT draws in this way
    if (!customFetch || !forceStatelessResponses) return super.paint(params, signal, callback)
    const pictures: string[] = []
    for (let i = 0; i < Math.max(1, params.num); i++) {
      const picture = await drawWithChatGPT(customFetch, params, signal)
      pictures.push(picture)
      await callback?.(picture)
    }
    return pictures
  }
}
