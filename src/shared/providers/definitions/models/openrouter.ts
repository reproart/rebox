import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import { extractReasoningMiddleware, wrapLanguageModel } from 'ai'
import AbstractAISDKModel from '../../../models/abstract-ai-sdk'
import { ApiError } from '../../../models/errors'
import { fetchRemoteModels } from '../../../models/openai-compatible'
import type { ThinkingFamily } from '../../../models/thinking'
import type { ProviderModelInfo } from '../../../types'
import type { ModelDependencies } from '../../../types/adapters'
import { buildOpenRouterImageRequest, OPENROUTER_IMAGES_URL, parseOpenRouterImageResponse } from './openrouter-images'

interface Options {
  apiKey: string
  model: ProviderModelInfo
  temperature?: number
  topP?: number
  maxOutputTokens?: number
  stream?: boolean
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
        'HTTP-Referer': 'https://github.com/reproart/rebox',
        'X-Title': 'Rebox',
      },
    })
  }

  protected getChatModel() {
    const provider = this.getProvider()
    return wrapLanguageModel({
      model: provider.languageModel(this.options.model.modelId),
      middleware: extractReasoningMiddleware({ tagName: 'think' }),
    })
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
          'HTTP-Referer': 'https://github.com/reproart/rebox',
          'X-Title': 'Rebox',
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
