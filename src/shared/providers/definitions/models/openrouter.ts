import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import { extractReasoningMiddleware, type ModelMessage, type ToolSet, wrapLanguageModel } from 'ai'
import AbstractAISDKModel from '../../../models/abstract-ai-sdk'
import { addAnthropicCacheControl, type CacheLife, markLastMessage } from '../../../models/anthropic-cache'
import { ApiError } from '../../../models/errors'
import { takesMarks } from '../../../models/openai-cache'
import { fetchRemoteModels } from '../../../models/openai-compatible'
import type { ThinkingFamily } from '../../../models/thinking'
import type { CallChatCompletionOptions, ChatStreamOptions, ModelStreamPart } from '../../../models/types'
import type { ProviderModelInfo, StreamTextResult } from '../../../types'
import type { ModelDependencies } from '../../../types/adapters'
import { buildOpenRouterImageRequest, OPENROUTER_IMAGES_URL, parseOpenRouterImageResponse } from './openrouter-images'
import { BRAND, REPO_URL } from '../../../brand'

interface Options {
  apiKey: string
  model: ProviderModelInfo
  temperature?: number
  topP?: number
  maxOutputTokens?: number
  stream?: boolean
}

/** Qwen keeps a cache only where it is told to, and only these know how */
const QWEN_WITH_MARKS = /^qwen\/(qwen3-max|qwen-plus|qwen3\.6-plus|qwen3-coder-plus|qwen3-coder-flash)$/

/**
 * Whose cache wants marks, by the name of the model. OpenRouter turns the marks of Claude into those of OpenAI.
 * `steps`: also in the steps of an answer; OpenAI sets that one by itself, and has room for three more.
 * See: https://openrouter.ai/docs/guides/best-practices/prompt-caching
 */
export function cacheMarks(modelId: string): { life?: CacheLife; steps: boolean } | undefined {
  const id = modelId.replace(/:[\w-]+$/, '')
  if (id.startsWith('anthropic/')) return { life: '1h', steps: true }
  if (id.startsWith('openai/') && takesMarks(id.slice('openai/'.length))) return { steps: false }
  if (QWEN_WITH_MARKS.test(id)) return { steps: true }
  return undefined
}

export default class OpenRouter extends AbstractAISDKModel {
  public name = 'OpenRouter'

  protected getThinkingFamily(): ThinkingFamily {
    return { kind: 'openrouter' }
  }

  constructor(
    public options: Options,
    dependencies: ModelDependencies
  ) {
    super(options, dependencies)
  }

  protected getCallSettings() {
    return {
      temperature: this.options.temperature,
      topP: this.options.topP,
      maxOutputTokens: this.options.maxOutputTokens,
    }
  }

  protected getProvider() {
    return createOpenRouter({
      apiKey: this.options.apiKey,
      headers: {
        'HTTP-Referer': REPO_URL,
        'X-Title': BRAND.name,
      },
    })
  }

  protected getChatModel(options?: CallChatCompletionOptions) {
    const provider = this.getProvider()
    return wrapLanguageModel({
      model: provider.languageModel(
        this.options.model.modelId,
        // OpenRouter keeps a chat at one provider, where its cache is. Without a name it knows the chat by its first
        // message, and that of ours has a tail in the first request only (see tail-context.ts)
        options?.sessionId ? { extraBody: { session_id: options.sessionId } } : undefined
      ),
      middleware: extractReasoningMiddleware({ tagName: 'think' }),
    })
  }

  /** The messages with the marks of the cache, for the makers that want them; the others keep it by themselves */
  private prepared(messages: ModelMessage[]): ModelMessage[] {
    const marks = cacheMarks(this.options.model.modelId)
    return marks ? addAnthropicCacheControl(messages, marks.life) : messages
  }

  protected stepMessages(messages: ModelMessage[]): ModelMessage[] {
    return cacheMarks(this.options.model.modelId)?.steps ? markLastMessage(messages) : messages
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

  /**
   * Image generation via OpenRouter's dedicated Image API (one image per request).
   * The SDK's imageModel() goes through chat completions, which newer image models don't support.
   */
  public async paint(
    params: {
      prompt: string
      images?: { imageUrl: string }[]
      num: number
      aspectRatio?: string
    },
    signal?: AbortSignal,
    callback?: (picBase64: string) => void | Promise<void>
  ): Promise<string[]> {
    const results: string[] = []
    for (let i = 0; i < Math.max(1, params.num); i++) {
      const body = buildOpenRouterImageRequest({
        modelId: this.options.model.modelId,
        prompt: params.prompt,
        aspectRatio: params.aspectRatio,
        images: params.images,
      })
      const response = await this.dependencies.request.apiRequest({
        url: OPENROUTER_IMAGES_URL,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          'HTTP-Referer': REPO_URL,
          'X-Title': BRAND.name,
        },
        body: JSON.stringify(body),
        signal,
        // Image generation is billable; retries could double-charge.
        retry: 0,
      })
      const images = parseOpenRouterImageResponse(await response.json())
      if (images.length === 0) {
        throw new ApiError(`OpenRouter returned no images for model ${this.options.model.modelId}`)
      }
      for (const image of images) {
        results.push(image)
        await callback?.(image)
      }
    }
    return results
  }

  public async listModels(): Promise<ProviderModelInfo[]> {
    return fetchRemoteModels(
      {
        apiHost: 'https://openrouter.ai/api/v1',
        apiKey: this.options.apiKey,
        useProxy: false,
      },
      this.dependencies
    ).catch((err) => {
      console.error(err)
      return []
    })
  }
}
