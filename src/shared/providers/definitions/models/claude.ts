import { type AnthropicProviderOptions, createAnthropic } from '@ai-sdk/anthropic'
import type { ModelMessage, ToolSet } from 'ai'
import AbstractAISDKModel, { type CallSettings } from '../../../models/abstract-ai-sdk'
import { addAnthropicCacheControl, markLastMessage } from '../../../models/anthropic-cache'
import { ApiError } from '../../../models/errors'
import type { ThinkingFamily } from '../../../models/thinking'
import type { CallChatCompletionOptions, ChatStreamOptions, ModelStreamPart } from '../../../models/types'
import type { ProviderModelInfo, StreamTextResult } from '../../../types'
import type { ModelDependencies } from '../../../types/adapters'
import { normalizeClaudeHost } from '../../../utils/llm_utils'

const OAUTH_IDENTITY = "You are Claude Code, Anthropic's official CLI for Claude."

interface Options {
  claudeApiKey: string
  claudeApiHost: string
  model: ProviderModelInfo
  temperature?: number
  topP?: number
  maxOutputTokens?: number
  stream?: boolean
  extraHeaders?: Record<string, string>
  customFetch?: typeof globalThis.fetch
  authToken?: string
  isOAuth?: boolean
}

export default class Claude extends AbstractAISDKModel {
  public name = 'Claude'

  isSupportToolResultMedia() {
    return true
  }

  protected getThinkingFamily(): ThinkingFamily {
    return { kind: 'anthropic' }
  }

  constructor(
    public options: Options,
    dependencies: ModelDependencies
  ) {
    super(options, dependencies)
  }

  protected getProvider() {
    const authOptions = this.options.authToken
      ? { authToken: this.options.authToken }
      : { apiKey: this.options.claudeApiKey }
    return createAnthropic({
      ...authOptions,
      baseURL: normalizeClaudeHost(this.options.claudeApiHost).apiHost,
      fetch: this.options.customFetch,
      headers: {
        'anthropic-dangerous-direct-browser-access': 'true',
        ...this.options.extraHeaders,
      },
    })
  }

  protected getChatModel() {
    const provider = this.getProvider()
    return provider.languageModel(this.options.model.modelId)
  }

  protected getCallSettings(options: CallChatCompletionOptions): CallSettings {
    const isModelSupportReasoning = this.isSupportReasoning()
    let providerOptions = {} as { anthropic: AnthropicProviderOptions }
    if (isModelSupportReasoning) {
      providerOptions = {
        anthropic: {
          ...(options.providerOptions?.claude || {}),
        },
      }
    }

    // Anthropic API requires only one of temperature or topP to be specified
    // Prefer temperature as recommended by Anthropic
    const callSettings: CallSettings = {
      providerOptions,
      maxOutputTokens: this.options.maxOutputTokens,
    }

    // Only include temperature or topP if defined, and only one of them
    if (this.options.temperature !== undefined) {
      callSettings.temperature = this.options.temperature
    } else if (this.options.topP !== undefined) {
      callSettings.topP = this.options.topP
    }

    return callSettings
  }

  /** The messages with the marks of the cache, and what an account signed in needs in front of them */
  private prepared(messages: ModelMessage[]): ModelMessage[] {
    // Anthropic OAuth tokens require Claude Code identity passphrase as the first system block
    const all: ModelMessage[] = this.options.isOAuth
      ? [{ role: 'system', content: OAUTH_IDENTITY }, ...messages]
      : messages
    // another server at this address may not know the longer life
    const own = normalizeClaudeHost(this.options.claudeApiHost).apiHost.startsWith('https://api.anthropic.com')
    return addAnthropicCacheControl(all, own ? '1h' : undefined)
  }

  protected stepMessages(messages: ModelMessage[]): ModelMessage[] {
    return markLastMessage(messages)
  }

  public async chat(messages: ModelMessage[], options: CallChatCompletionOptions): Promise<StreamTextResult> {
    return super.chat(this.prepared(messages), options)
  }

  public async *chatStream<T extends ToolSet>(
    messages: ModelMessage[],
    options: ChatStreamOptions
  ): AsyncGenerator<ModelStreamPart<T>> {
    yield* super.chatStream<T>(this.prepared(messages), options)
  }

  // https://docs.anthropic.com/en/docs/api/models
  public async listModels(): Promise<ProviderModelInfo[]> {
    type Response = {
      data: { id: string; type: string }[]
    }
    const url = `${this.options.claudeApiHost}/models?limit=990`
    const headers: Record<string, string> = {
      'anthropic-version': '2023-06-01',
      ...this.options.extraHeaders,
    }
    if (this.options.authToken) {
      headers['Authorization'] = `Bearer ${this.options.authToken}`
    } else if (this.options.claudeApiKey) {
      headers['x-api-key'] = this.options.claudeApiKey
    }
    const res = await this.dependencies.request.apiRequest({
      url: url,
      method: 'GET',
      headers,
    })
    const json: Response = await res.json()
    if (!json['data']) {
      throw new ApiError(JSON.stringify(json))
    }
    return json['data']
      .filter((item) => item.type === 'model')
      .map((item) => ({
        modelId: item.id,
        type: 'chat',
      }))
  }
}
