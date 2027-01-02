import { withCacheMarks } from '../../../models/openai-cache'
import { withoutResponseFormat } from '../image-models'
import { createOpenAI } from '@ai-sdk/openai'
import { extractReasoningMiddleware, wrapLanguageModel } from 'ai'
import AbstractAISDKModel from '../../../models/abstract-ai-sdk'
import { fetchRemoteModels } from '../../../models/openai-compatible'
import type { ThinkingFamily } from '../../../models/thinking'
import type { CallChatCompletionOptions } from '../../../models/types'
import { createFetchWithProxy } from '../../../models/utils/fetch-proxy'
import type { ProviderModelInfo } from '../../../types'
import type { ModelDependencies } from '../../../types/adapters'
import { normalizeOpenAIApiHostAndPath } from '../../../utils/llm_utils'
import { BRAND, REPO_URL } from '../../../brand'

interface Options {
  apiKey: string
  apiHost: string
  model: ProviderModelInfo
  dalleStyle: 'vivid' | 'natural'
  temperature?: number
  topP?: number
  maxOutputTokens?: number
  injectDefaultMetadata: boolean
  useProxy: boolean
  stream?: boolean
  extraHeaders?: Record<string, string>
  customFetch?: typeof globalThis.fetch
  listModelsFallback?: ProviderModelInfo[]
  /** Skip remote model fetching and use listModelsFallback directly (e.g. OAuth tokens that can't access /models) */
  skipRemoteModelList?: boolean
  /** Skip host normalization (e.g. for Copilot API which doesn't use /v1 prefix) */
  skipHostNormalization?: boolean
}

export default class OpenAI extends AbstractAISDKModel {
  public name = 'OpenAI'

  protected getThinkingFamily(): ThinkingFamily {
    return { kind: 'openai' }
  }
  public options: Options

  constructor(options: Options, dependencies: ModelDependencies) {
    super(options, dependencies)
    if (options.skipHostNormalization) {
      this.options = options
    } else {
      const { apiHost } = normalizeOpenAIApiHostAndPath(options)
      this.options = { ...options, apiHost }
    }
  }

  static isSupportTextEmbedding() {
    return true
  }

  protected getProvider() {
    return this.providerWith(this.options.customFetch || createFetchWithProxy(this.options.useProxy, this.dependencies))
  }

  private providerWith(send: typeof globalThis.fetch) {
    let headers: Record<string, string> | undefined
    if (this.options.extraHeaders && Object.keys(this.options.extraHeaders).length > 0) {
      headers = this.options.extraHeaders
    } else if (this.options.apiHost.includes('openrouter.ai')) {
      headers = {
        'HTTP-Referer': REPO_URL,
        'X-Title': BRAND.name,
      }
    } else if (this.options.apiHost.includes('aihubmix.com')) {
      headers = {
        'APP-Code': 'VAFU9221',
      }
    }

    return createOpenAI({
      apiKey: this.options.apiKey,
      baseURL: this.options.apiHost,
      fetch: send,
      headers,
    })
  }

  /** OpenAI itself: other servers of this kind may not know what it takes for its cache */
  private isOpenAI(): boolean {
    return this.options.apiHost.startsWith('https://api.openai.com')
  }

  protected getChatModel() {
    const send = this.options.customFetch || createFetchWithProxy(this.options.useProxy, this.dependencies)
    const provider = this.providerWith(this.isOpenAI() ? withCacheMarks(send, 'chat completions') : send)
    return wrapLanguageModel({
      model: provider.chat(this.options.model.modelId),
      middleware: extractReasoningMiddleware({ tagName: 'think' }),
    })
  }

  protected getImageModel(modelId?: string) {
    const provider = this.providerWith(
      withoutResponseFormat(this.options.customFetch || createFetchWithProxy(this.options.useProxy, this.dependencies))
    )
    return provider.image(modelId || this.options.model.modelId)
  }

  protected getCallSettings(options: CallChatCompletionOptions) {
    const isModelSupportReasoning = this.isSupportReasoning()
    let providerOptions = {}
    if (isModelSupportReasoning) {
      providerOptions = {
        openai: options.providerOptions?.openai || {},
      }
    }

    // requests of one chat to one machine, where its cache is
    if (options.sessionId && this.isOpenAI()) {
      providerOptions = {
        ...providerOptions,
        openai: { ...options.providerOptions?.openai, promptCacheKey: options.sessionId },
      }
    }

    return {
      temperature: this.options.temperature,
      topP: this.options.topP,
      maxOutputTokens: this.options.maxOutputTokens,
      providerOptions,
    }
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
        extraHeaders: this.options.extraHeaders,
        customFetch: this.options.customFetch,
      },
      this.dependencies
    ).catch((error) => {
      if (this.options.listModelsFallback) {
        console.warn(`[OpenAI] Failed to fetch remote models for ${this.options.apiHost}, using fallback.`, error)
        return this.options.listModelsFallback
      }
      throw error
    })
  }
}
