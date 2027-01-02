import type { LanguageModelV3, LanguageModelV3Middleware } from '@ai-sdk/provider'
import {
  APICallError,
  type EmbeddingModel,
  type FinishReason,
  experimental_generateImage as generateImage,
  type ImageModel,
  type JSONValue,
  type LanguageModelUsage,
  type ModelMessage,
  type Provider,
  simulateStreamingMiddleware,
  stepCountIs,
  streamText,
  type TextStreamPart,
  type ToolCallRepairFunction,
  type ToolSet,
  type TypedToolCall,
  type TypedToolError,
  type TypedToolResult,
  wrapLanguageModel,
} from 'ai'
import { createRetryable, isErrorAttempt, type RetryContext } from 'ai-retry'
import type {
  MessageContentParts,
  MessageReasoningPart,
  MessageTextPart,
  MessageToolCallPart,
  ProviderModelInfo,
  StreamTextResult,
} from '../types'
import type { ModelDependencies } from '../types/adapters'
import { argumentsOf, CALL_TOOL } from '../tools-on-demand'
import { openAIImageSize } from '../providers/definitions/image-models'
import { ApiError, ChatboxAIAPIError, NetworkError } from './errors'
import {
  effortAfterRejection,
  mergeProviderOptions,
  type ThinkingFamily,
  templateKwargsRejected,
  thinkingProviderOptions,
  withoutTemplateKwargs,
} from './thinking'
import type {
  CallChatCompletionOptions,
  ChatStreamOptions,
  ModelInterface,
  ModelStatus,
  ModelStreamPart,
} from './types'

const RETRY_CONFIG = {
  MAX_ATTEMPTS: 5,
  INITIAL_DELAY_MS: 1000,
  BACKOFF_FACTOR: 2,
} as const

/**
 * Retryable from a billing-safety perspective: upstream rejected or crashed
 * before running the model, so retrying will not cause duplicate charges.
 * Covers 5xx (server-side failure) and 429 (rate-limited before processing).
 */
function isRetryableStatusCode(code: number): boolean {
  return code === 429 || (code >= 500 && code < 600)
}

function isRetryableStatusError(error: unknown): boolean {
  if (APICallError.isInstance(error)) {
    const statusCode = error.statusCode
    return statusCode !== undefined && isRetryableStatusCode(statusCode)
  }
  if (error && typeof error === 'object' && 'statusCode' in error) {
    const statusCode = (error as { statusCode: unknown }).statusCode
    return typeof statusCode === 'number' && isRetryableStatusCode(statusCode)
  }
  if (error instanceof ApiError && error.message) {
    const match = error.message.match(/Status Code (\d+)/)
    if (match) {
      return isRetryableStatusCode(parseInt(match[1], 10))
    }
  }
  return false
}

class StatusQueue {
  private queue: ModelStatus[] = []
  private version = 0
  private waiters = new Set<() => void>()

  push(status: ModelStatus): void {
    this.queue.push(status)
    this.version += 1
    for (const waiter of this.waiters) {
      waiter()
    }
    this.waiters.clear()
  }

  shift(): ModelStatus | undefined {
    return this.queue.shift()
  }

  getVersion(): number {
    return this.version
  }

  waitForChange(version: number): { promise: Promise<void>; cancel: () => void } {
    if (this.version !== version || this.queue.length > 0) {
      return { promise: Promise.resolve(), cancel: () => undefined }
    }

    let resolveWaiter: (() => void) | undefined
    const promise = new Promise<void>((resolve) => {
      resolveWaiter = resolve
      this.waiters.add(resolve)
    })

    return {
      promise,
      cancel: () => {
        if (resolveWaiter) {
          this.waiters.delete(resolveWaiter)
        }
      },
    }
  }
}

// ai sdk CallSettings类型的子集
export interface CallSettings {
  temperature?: number
  topP?: number
  maxOutputTokens?: number
  providerOptions?: Record<string, Record<string, JSONValue>>
  system?: string
}

interface ToolExecutionResult {
  toolCallId: string
  result: unknown
  isError?: boolean
}

/** reasoning effort values a server rejected → what to send instead (null = nothing), per provider + model */
const learnedEfforts = new Map<string, Record<string, string | null>>()

/** provider + model keys whose server refused chat_template_kwargs (see templateKwargsRejected): never sent again */
const noTemplateKwargs = new Set<string>()

/** Copy of providerOptions with every reasoningEffort mapped through fn (null removes it) */
function replaceEffort(
  providerOptions: Record<string, Record<string, JSONValue>>,
  fn: (effort: string) => string | null
): Record<string, Record<string, JSONValue>> {
  const out: Record<string, Record<string, JSONValue>> = {}
  for (const [key, value] of Object.entries(providerOptions)) {
    const effort = value.reasoningEffort
    if (typeof effort !== 'string') {
      out[key] = value
      continue
    }
    const { reasoningEffort: _drop, ...rest } = value
    const next = fn(effort)
    out[key] = next === null ? rest : { ...rest, reasoningEffort: next }
  }
  return out
}

/**
 * With the descriptions on request (see shared/tools-on-demand.ts) a model may call a tool from the list by its own name,
 * as if it were declared: the call is meant, so it is put through.
 */
export const throughCallTool: ToolCallRepairFunction<ToolSet> = async ({ toolCall, tools }) =>
  toolCall.toolName in tools || !(CALL_TOOL in tools)
    ? null
    : {
        ...toolCall,
        toolName: CALL_TOOL,
        input: JSON.stringify({ name: toolCall.toolName, arguments: argumentsOf(toolCall.input) }),
      }

export default abstract class AbstractAISDKModel implements ModelInterface {
  public name = 'AI SDK Model'
  public injectDefaultMetadata = true
  public modelId = ''

  public isSupportToolUse() {
    return this.options.model.capabilities?.includes('tool_use') || false
  }
  public isSupportVision() {
    return this.options.model.capabilities?.includes('vision') || false
  }
  /** Whether a picture in a tool's result goes to the provider as a picture; false: it goes as a note (shared/tool-media.ts) */
  public isSupportToolResultMedia() {
    return false
  }
  public isSupportReasoning() {
    return this.options.model.capabilities?.includes('reasoning') || false
  }

  static isSupportTextEmbedding() {
    return false
  }

  public constructor(
    public options: { model: ProviderModelInfo; stream?: boolean },
    protected dependencies: ModelDependencies
  ) {
    this.modelId = options.model.modelId
  }

  protected abstract getProvider(
    options: CallChatCompletionOptions
  ): Pick<Provider, 'languageModel'> & Partial<Pick<Provider, 'embeddingModel' | 'imageModel'>>

  protected abstract getChatModel(options: CallChatCompletionOptions): LanguageModelV3

  protected getImageModel(): ImageModel | null {
    return null
  }

  protected getTextEmbeddingModel(options: CallChatCompletionOptions): EmbeddingModel | null {
    const provider = this.getProvider(options)
    if (provider.embeddingModel) {
      return provider.embeddingModel(this.options.model.modelId)
    }
    return null
  }

  public isSupportSystemMessage() {
    return true
  }

  protected getCallSettings(_options: CallChatCompletionOptions): CallSettings {
    return {}
  }

  /** How this provider's API expresses reasoning (see thinking.ts); null = the unified level is not applied */
  protected getThinkingFamily(): ThinkingFamily | null {
    return null
  }

  /** The provider's call settings plus the unified thinking level (when set and the model reasons) */
  private resolveCallSettings(options: CallChatCompletionOptions): CallSettings {
    const settings = this.getCallSettings(options)
    const family = this.getThinkingFamily()
    if (!family || !options.thinkingLevel || options.thinkingLevel === 'auto' || !this.isSupportReasoning()) {
      return settings
    }
    const providerOptions = mergeProviderOptions(
      settings.providerOptions,
      thinkingProviderOptions(options.thinkingLevel, family)
    )
    // the efforts the server refused earlier are replaced at every request (see learnedEffortMiddleware), not here
    return { ...settings, providerOptions }
  }

  private effortKey() {
    return `${this.name}|${this.options.model?.modelId ?? ''}`
  }

  /**
   * Applies an effort value this server rejected earlier → the one it accepted (see effortAfterRejection).
   * It is done on every request of a reply, each step included: a reply that calls a tool has two or more, and the
   * second one must not go out with the effort that was refused in the first.
   */
  private withLearnedEffort(providerOptions: CallSettings['providerOptions']): CallSettings['providerOptions'] {
    if (!providerOptions) return providerOptions
    // a server that refused chat_template_kwargs gets none (and "off" as the lowest effort), then the learned efforts
    const options = noTemplateKwargs.has(this.effortKey()) ? withoutTemplateKwargs(providerOptions) : providerOptions
    const learned = learnedEfforts.get(this.effortKey())
    if (!learned) return options
    return replaceEffort(options, (effort) => (effort in learned ? learned[effort] : effort))
  }

  private learnedEffortMiddleware(): LanguageModelV3Middleware {
    return {
      specificationVersion: 'v3',
      transformParams: async ({ params }) => {
        const providerOptions = this.withLearnedEffort(params.providerOptions as CallSettings['providerOptions'])
        return providerOptions === params.providerOptions
          ? params
          : { ...params, providerOptions: providerOptions as never }
      },
    }
  }

  /**
   * One retry when the server rejects the reasoning effort value: with the nearest value it names,
   * or without the parameter. The substitution is remembered for this model.
   */
  private effortRejectionRetry(callSettings: CallSettings, baseModel: LanguageModelV3) {
    // the efforts that were refused in this reply: each is answered once, so that a server that refuses them all does not loop
    const tried = new Set<string>()
    return (context: RetryContext<LanguageModelV3>) => {
      if (!isErrorAttempt(context.current) || !callSettings.providerOptions) return undefined
      const { error } = context.current
      const body = (error as { responseBody?: string }).responseBody ?? ''
      const text = `${error instanceof Error ? error.message : String(error)} ${body}`
      let asked: string | undefined
      replaceEffort(callSettings.providerOptions, (effort) => {
        asked ??= effort
        return effort
      })
      if (!asked) return undefined
      // what really went out: the effort that was asked for, or the one this server accepted instead earlier
      const learned = learnedEfforts.get(this.effortKey()) ?? {}
      const sent = asked in learned ? learned[asked] : asked
      if (sent === null || tried.has(sent)) return undefined
      const substitute = effortAfterRejection(text, sent)
      if (substitute === undefined) return undefined
      tried.add(sent)
      const key = this.effortKey()
      learnedEfforts.set(key, { ...learned, [asked]: substitute })
      return {
        model: baseModel,
        // one more attempt with this model (the attempts so far, the failed one included, plus this one): after a
        // retry without chat_template_kwargs the effort may still be refused, and is answered here too
        maxAttempts: context.attempts.length + 1,
        options: { providerOptions: replaceEffort(callSettings.providerOptions, () => substitute) },
      }
    }
  }

  /**
   * One retry when the server refuses chat_template_kwargs (vLLM's Mistral tokenizer path): the same request without
   * them; the server is remembered, so later requests and the reply's next steps go out without them
   * (withLearnedEffort).
   */
  private templateKwargsRejectionRetry(callSettings: CallSettings, baseModel: LanguageModelV3) {
    return (context: RetryContext<LanguageModelV3>) => {
      if (!isErrorAttempt(context.current) || !callSettings.providerOptions) return undefined
      const key = this.effortKey()
      if (noTemplateKwargs.has(key)) return undefined
      const stripped = withoutTemplateKwargs(callSettings.providerOptions)
      if (stripped === callSettings.providerOptions) return undefined
      const { error } = context.current
      const body = (error as { responseBody?: string }).responseBody ?? ''
      if (!templateKwargsRejected(`${error instanceof Error ? error.message : String(error)} ${body}`)) return undefined
      noTemplateKwargs.add(key)
      return { model: baseModel, maxAttempts: context.attempts.length + 1, options: { providerOptions: stripped } }
    }
  }

  /** The messages of a further step of an answer: a provider may have something to say of its cache */
  protected stepMessages(messages: ModelMessage[]): ModelMessage[] {
    return messages
  }

  public async chat(messages: ModelMessage[], options: CallChatCompletionOptions): Promise<StreamTextResult> {
    try {
      return await this._callChatCompletion(messages, options)
    } catch (e) {
      if (e instanceof ChatboxAIAPIError) {
        throw e
      }
      // 如果当前模型不支持图片输入，抛出对应的错误
      if (
        e instanceof ApiError &&
        e.message.includes('Invalid content type. image_url is only supported by certain models.')
      ) {
        // 根据当前 IP，判断是否在错误中推荐 Chatbox AI 4
        const remoteConfig = this.dependencies.getRemoteConfig()
        if (remoteConfig.setting_chatboxai_first) {
          throw ChatboxAIAPIError.fromCodeName('model_not_support_image', 'model_not_support_image')
        } else {
          throw ChatboxAIAPIError.fromCodeName('model_not_support_image', 'model_not_support_image_2')
        }
      }

      // 添加请求信息到 Sentry
      this.dependencies.sentry.withScope((scope) => {
        scope.setTag('provider_name', this.name)
        scope.setExtra('messages', JSON.stringify(messages))
        scope.setExtra('options', JSON.stringify(options))
        this.dependencies.sentry.captureException(e)
      })
      throw e
    }
  }

  public async *chatStream<T extends ToolSet>(
    messages: ModelMessage[],
    options: ChatStreamOptions
  ): AsyncGenerator<ModelStreamPart<T>> {
    let baseModel = wrapLanguageModel({ model: this.getChatModel(options), middleware: this.learnedEffortMiddleware() })
    const callSettings = this.resolveCallSettings(options)

    if (this.options.stream === false) {
      baseModel = wrapLanguageModel({
        model: baseModel,
        middleware: simulateStreamingMiddleware(),
      })
    }

    const statusQueue = new StatusQueue()

    const retryableStatusAttempt = (context: RetryContext<LanguageModelV3>) => {
      if (isErrorAttempt(context.current)) {
        const { error } = context.current
        if (isRetryableStatusError(error)) {
          return {
            model: baseModel,
            maxAttempts: RETRY_CONFIG.MAX_ATTEMPTS,
            delay: RETRY_CONFIG.INITIAL_DELAY_MS,
            backoffFactor: RETRY_CONFIG.BACKOFF_FACTOR,
          }
        }
      }
      return undefined
    }

    const model = createRetryable({
      model: baseModel,
      retries: [
        this.templateKwargsRejectionRetry(callSettings, baseModel),
        this.effortRejectionRetry(callSettings, baseModel),
        retryableStatusAttempt,
      ],
      onError: (context) => {
        if (isErrorAttempt(context.current)) {
          const { error } = context.current
          const errorMessage = error instanceof Error ? error.message : String(error)
          console.debug(`[ai-retry] Error on attempt ${context.attempts.length}:`, errorMessage)
        }
      },
      onRetry: (context) => {
        const attemptNumber = context.attempts.length + 1
        const lastError = context.attempts[context.attempts.length - 1]
        const errorMessage =
          lastError && 'error' in lastError
            ? lastError.error instanceof Error
              ? lastError.error.message
              : String(lastError.error)
            : 'Unknown error'

        console.debug(`[ai-retry] Retrying attempt ${attemptNumber}/${RETRY_CONFIG.MAX_ATTEMPTS}`)

        statusQueue.push({
          type: 'retrying',
          attempt: attemptNumber,
          maxAttempts: RETRY_CONFIG.MAX_ATTEMPTS,
          error: errorMessage,
        })
      },
    })

    const result = streamText({
      model,
      messages,
      stopWhen: stepCountIs(options.maxSteps || Number.MAX_SAFE_INTEGER),
      tools: options.tools as T | undefined,
      abortSignal: options.signal,
      ...callSettings,
      // Billable POST retries are handled explicitly by the `ai-retry` wrapper above
      // (covers 5xx and 429, which are safe because upstream hasn't processed the request).
      // AI SDK's default retry (2x) would also fire on arbitrary network errors, which
      // could double-charge if the server processed the request before the connection died.
      // Kept last so provider `callSettings` cannot accidentally re-enable retries.
      maxRetries: 0,
      prepareStep: ({ stepNumber, messages }) =>
        stepNumber > 0 ? { messages: this.stepMessages(messages) } : undefined,
      // what the step used, for the spending (see shared/spending.ts): every call of every model passes here
      onStepFinish: (step) => this.dependencies.onStep?.(step, options.meter),
      experimental_repairToolCall: throughCallTool,
    })

    const streamIterator = result.fullStream[Symbol.asyncIterator]()
    let nextChunk = streamIterator.next()

    while (true) {
      let status = statusQueue.shift()
      while (status) {
        yield { type: 'status', status }
        status = statusQueue.shift()
      }

      const currentVersion = statusQueue.getVersion()
      const statusWait = statusQueue.waitForChange(currentVersion)
      let next: { type: 'chunk'; iteration: IteratorResult<TextStreamPart<T>> } | { type: 'status' }
      try {
        next = await Promise.race([
          nextChunk.then((iteration) => ({ type: 'chunk' as const, iteration })),
          statusWait.promise.then(() => ({ type: 'status' as const })),
        ])
      } finally {
        statusWait.cancel()
      }

      if (next.type === 'status') {
        continue
      }

      if (next.iteration.done) {
        break
      }

      const chunk = next.iteration.value
      nextChunk = streamIterator.next()
      if (chunk.type === 'error') {
        this.handleError(chunk.error)
      }

      yield chunk
    }

    let status = statusQueue.shift()
    while (status) {
      yield { type: 'status', status }
      status = statusQueue.shift()
    }
  }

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
    const imageModel = this.getImageModel()
    if (!imageModel) {
      throw new ApiError('Provider doesnt support image generation')
    }
    const size = openAIImageSize(typeof imageModel === 'string' ? imageModel : imageModel.modelId, params.aspectRatio)
    const result = await generateImage({
      model: imageModel,
      // with pictures to go by, the provider changes them (the "edits" of OpenAI's API) instead of drawing anew
      prompt: params.images?.length
        ? { text: params.prompt, images: params.images.map((i) => i.imageUrl) }
        : params.prompt,
      ...(size ? { size } : {}),
      n: params.num,
      abortSignal: signal,
      // Image generation is billable; network-error retries could double-charge.
      maxRetries: 0,
    })
    const dataUrls = result.images.map((image) => `data:${image.mediaType};base64,${image.base64}`)
    for (const dataUrl of dataUrls) {
      await callback?.(dataUrl)
    }
    return dataUrls
  }

  /**
   * Adds a content part to the message and handles timing for reasoning parts
   * @param contentPart - The content part to add
   * @param contentParts - Array of existing content parts
   * @param options - Call options with result change callback
   */
  private addContentPart(
    contentPart: MessageContentParts[number],
    contentParts: MessageContentParts,
    options: CallChatCompletionOptions
  ): void {
    // Handle timing for reasoning parts in non-streaming mode
    if (contentPart.type === 'reasoning') {
      const reasoningPart = contentPart as MessageReasoningPart
      const now = Date.now()
      reasoningPart.startTime = now
      // In non-streaming mode, reasoning content arrives complete, so we set
      // a minimal duration to indicate the thinking process occurred
      reasoningPart.duration = 1
    }
    contentParts.push(contentPart)
    options.onResultChange?.({ contentParts })
  }

  private processToolCalls<T extends ToolSet>(
    toolCalls: TypedToolCall<T>[],
    contentParts: MessageContentParts,
    options: CallChatCompletionOptions
  ): void {
    for (const toolCall of toolCalls) {
      const args = toolCall.input
      this.addContentPart(
        {
          type: 'tool-call',
          state: 'call',
          toolCallId: toolCall.toolCallId,
          toolName: toolCall.toolName,
          args,
        },
        contentParts,
        options
      )
    }
  }

  private processToolResults<T extends ToolSet>(
    toolResults: TypedToolResult<T>[],
    contentParts: MessageContentParts,
    options: CallChatCompletionOptions
  ): void {
    for (const toolResult of toolResults) {
      const result = toolResult.output
      const mappedResult: ToolExecutionResult = {
        toolCallId: toolResult.toolCallId,
        result,
      }
      this.updateToolResultPart(mappedResult, contentParts)
      options.onResultChange?.({ contentParts })
    }
  }

  private processToolErrors<T extends ToolSet>(
    toolErrors: TypedToolError<T>[],
    contentParts: MessageContentParts,
    options: CallChatCompletionOptions
  ): void {
    for (const toolError of toolErrors) {
      const serializedError =
        toolError.error instanceof Error
          ? {
              name: toolError.error.name,
              message: toolError.error.message,
              stack: toolError.error.stack,
            }
          : toolError.error
      const mappedResult: ToolExecutionResult = {
        toolCallId: toolError.toolCallId,
        result: {
          error: serializedError,
          input: toolError.input,
          toolName: toolError.toolName,
        },
        isError: true,
      }
      this.updateToolResultPart(mappedResult, contentParts)
      options.onResultChange?.({ contentParts })
    }
  }

  private updateToolResultPart(toolResult: ToolExecutionResult, contentParts: MessageContentParts): void {
    const toolCallPart = contentParts.find((p) => p.type === 'tool-call' && p.toolCallId === toolResult.toolCallId) as
      | MessageToolCallPart
      | undefined

    if (toolCallPart) {
      const isError = toolResult.isError || (toolResult.result as unknown) instanceof Error
      if (isError) {
        if ((toolResult.result as unknown) instanceof Error) {
          const error = toolResult.result as Error
          console.debug('mcp tool execute error', error)
          toolCallPart.result = {
            name: error.name,
            message: error.message,
            stack: error.stack,
          }
        } else {
          console.debug('mcp tool execute error', toolResult.result)
          toolCallPart.result = toolResult.result ?? {
            message: 'Unknown tool error',
          }
        }
        toolCallPart.state = 'error'
      } else {
        toolCallPart.state = 'result'
        toolCallPart.result = toolResult.result
      }
    }
  }

  private createOrUpdateContentPart<T extends MessageTextPart | MessageReasoningPart>(
    textDelta: string,
    contentParts: MessageContentParts,
    currentPart: T | undefined,
    type: T['type']
  ): T {
    if (!currentPart) {
      currentPart = { type, text: '' } as T
      contentParts.push(currentPart)
    }
    currentPart.text += textDelta
    return currentPart
  }

  private createOrUpdateTextPart(
    textDelta: string,
    contentParts: MessageContentParts,
    currentTextPart: MessageTextPart | undefined
  ): MessageTextPart {
    return this.createOrUpdateContentPart(textDelta, contentParts, currentTextPart, 'text')
  }

  /**
   * Creates or updates a reasoning part with timing information for streaming responses
   * @param textDelta - New text to append to the reasoning content
   * @param contentParts - Array of message content parts
   * @param currentReasoningPart - Existing reasoning part to update, if any
   * @returns The updated or newly created reasoning part
   */
  private createOrUpdateReasoningPart(
    textDelta: string,
    contentParts: MessageContentParts,
    currentReasoningPart: MessageReasoningPart | undefined
  ): MessageReasoningPart {
    if (!currentReasoningPart) {
      // Create new reasoning part with start time for timer tracking in streaming mode
      currentReasoningPart = {
        type: 'reasoning',
        text: '',
        startTime: Date.now(), // Capture when thinking begins
      }
      contentParts.push(currentReasoningPart)
    }
    currentReasoningPart.text += textDelta
    return currentReasoningPart
  }

  private async processImageFile(
    mimeType: string,
    base64: string,
    contentParts: MessageContentParts,
    responseType: 'response' = 'response'
  ): Promise<void> {
    const storageKey = await this.dependencies.storage.saveImage(responseType, `data:${mimeType};base64,${base64}`)
    contentParts.push({ type: 'image', storageKey })
  }

  private async processStreamChunk<T extends ToolSet>(
    chunk: TextStreamPart<T>,
    contentParts: MessageContentParts,
    currentTextPart: MessageTextPart | undefined,
    currentReasoningPart: MessageReasoningPart | undefined,
    _options: CallChatCompletionOptions
  ): Promise<{
    currentTextPart: MessageTextPart | undefined
    currentReasoningPart: MessageReasoningPart | undefined
  }> {
    // Finalize reasoning duration when transitioning to other content types
    const finalizeReasoningDuration = () => {
      if (currentReasoningPart?.startTime && !currentReasoningPart.duration) {
        currentReasoningPart.duration = Date.now() - currentReasoningPart.startTime
      }
    }

    switch (chunk.type) {
      case 'text-delta':
        finalizeReasoningDuration()
        // clear current reasoning part
        return {
          currentTextPart: this.createOrUpdateTextPart(chunk.text, contentParts, currentTextPart),
          currentReasoningPart: undefined,
        }

      case 'reasoning-delta':
        // 部分提供方会随文本返回空的reasoning，防止分割正常的content
        if (chunk.text.trim()) {
          return {
            currentTextPart: undefined,
            currentReasoningPart: this.createOrUpdateReasoningPart(chunk.text, contentParts, currentReasoningPart),
          }
        }
        break

      case 'tool-call':
        finalizeReasoningDuration()
        this.processToolCalls([chunk], contentParts, _options)
        return {
          currentTextPart: undefined,
          currentReasoningPart: undefined,
        }

      case 'tool-result':
        this.processToolResults([chunk], contentParts, _options)
        break
      case 'tool-error':
        finalizeReasoningDuration()
        this.processToolErrors([chunk], contentParts, _options)
        break

      case 'file':
        if (chunk.file.mediaType?.startsWith('image/') && chunk.file.base64) {
          await this.processImageFile(chunk.file.mediaType, chunk.file.base64, contentParts)
          return {
            currentTextPart: undefined,
            currentReasoningPart: undefined,
          }
        }
        break
      case 'error':
        this.handleError(chunk.error)
        break
      case 'finish':
        break
      default:
        break
    }

    return { currentTextPart, currentReasoningPart }
  }

  private handleError(error: unknown, context: string = ''): never {
    if (APICallError.isInstance(error)) {
      const responseBody = this.sanitizeResponseBody(error.statusCode, error.responseBody)
      // no HTTP status: the request never got an answer (network, TLS, bad URL); say why
      const cause = error.cause instanceof Error ? error.cause.message : error.cause ? String(error.cause) : ''
      const reason = error.statusCode
        ? ''
        : `: ${error.message}${cause && !error.message.includes(cause) ? ` (${cause})` : ''}`
      throw new ApiError(`Error from ${this.name}${context}${reason}`, responseBody, error.statusCode)
    }
    // a network error keeps its kind: it says which server could not be reached, and the message shows what to check
    if (error instanceof ApiError || error instanceof NetworkError) {
      throw error
    }
    if (error instanceof ChatboxAIAPIError) {
      throw error
    }
    throw new ApiError(`Error from ${this.name}${context}: ${error}`)
  }

  /**
   * Sanitize HTML error pages (e.g., 502/503/504 gateway errors) from response bodies.
   */
  private sanitizeResponseBody(statusCode: number | undefined, responseBody: string | undefined): string {
    if (!responseBody) return ''
    const trimmed = responseBody.trimStart().toLowerCase()
    if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
      const statusMessages: Record<number, string> = {
        502: 'Bad Gateway',
        503: 'Service Unavailable',
        504: 'Gateway Timeout',
      }
      const statusMsg = statusCode ? statusMessages[statusCode] || `HTTP ${statusCode}` : 'Server Error'
      return `${statusMsg} - The server returned an HTML error page instead of a valid response.`
    }
    return responseBody
  }

  /**
   * Finalizes the result and ensures all reasoning parts have duration set
   * This is a fallback to ensure timing is captured even if not set during streaming
   * @param contentParts - Array of message content parts
   * @param usage - Token usage information
   * @param options - Call options with result change callback
   * @returns The finalized stream text result
   */
  private finalizeResult(
    contentParts: MessageContentParts,
    result: {
      usage?: LanguageModelUsage
      finishReason?: FinishReason
    },
    options: CallChatCompletionOptions
  ): StreamTextResult {
    // Fallback: Set final duration for any reasoning parts that don't have it yet
    // This should rarely be needed since we capture duration at transition points,
    // but provides safety for edge cases
    const now = Date.now()
    for (const part of contentParts) {
      if (part.type === 'reasoning' && part.startTime && !part.duration) {
        part.duration = now - part.startTime
      }
    }

    options.onResultChange?.({
      contentParts,
      tokenCount: result.usage?.outputTokens,
      tokensUsed: result.usage?.totalTokens,
    })
    return { contentParts, usage: result.usage, finishReason: result.finishReason }
  }

  private async handleStreamingCompletion<T extends ToolSet>(
    model: LanguageModelV3,
    coreMessages: ModelMessage[],
    options: CallChatCompletionOptions<T>,
    callSettings: CallSettings
  ): Promise<StreamTextResult> {
    const result = streamText({
      model,
      messages: coreMessages,
      stopWhen: stepCountIs(options.maxSteps || Number.MAX_SAFE_INTEGER),
      tools: options.tools,
      abortSignal: options.signal,
      ...callSettings,
      // Billable POST retries are handled explicitly by the `ai-retry` wrapper in
      // _callChatCompletion (covers 5xx and 429, which are safe because upstream
      // hasn't processed the request). AI SDK's default retry (2x) would fire on
      // arbitrary network errors too, which could double-charge if the server
      // processed the request before the connection died.
      // Kept last so provider `callSettings` cannot accidentally re-enable retries.
      maxRetries: 0,
      prepareStep: ({ stepNumber, messages }) =>
        stepNumber > 0 ? { messages: this.stepMessages(messages) } : undefined,
      // what the step used, for the spending (see shared/spending.ts): every call of every model passes here
      onStepFinish: (step) => this.dependencies.onStep?.(step, options.meter),
      experimental_repairToolCall: throughCallTool,
    })

    const contentParts: MessageContentParts = []
    let currentTextPart: MessageTextPart | undefined
    let currentReasoningPart: MessageReasoningPart | undefined

    try {
      for await (const chunk of result.fullStream) {
        // console.debug('stream chunk', chunk)

        // Handle error chunks
        if (chunk.type === 'error') {
          this.handleError(chunk.error)
        }

        const chunkResult = await this.processStreamChunk(
          chunk,
          contentParts,
          currentTextPart,
          currentReasoningPart,
          options
        )
        currentTextPart = chunkResult.currentTextPart
        currentReasoningPart = chunkResult.currentReasoningPart

        options.onResultChange?.({ contentParts })
      }
    } catch (error) {
      // Ensure reasoning parts get their duration set even if streaming is interrupted
      if (currentReasoningPart?.startTime && !currentReasoningPart.duration) {
        currentReasoningPart.duration = Date.now() - currentReasoningPart.startTime
      }
      throw error
    }

    return this.finalizeResult(
      contentParts,
      {
        usage: await result.totalUsage,
        finishReason: await result.finishReason,
      },
      options
    )
  }

  private async _callChatCompletion<T extends ToolSet>(
    coreMessages: ModelMessage[],
    options: CallChatCompletionOptions<T>
  ): Promise<StreamTextResult> {
    let baseModel = wrapLanguageModel({ model: this.getChatModel(options), middleware: this.learnedEffortMiddleware() })
    const callSettings = this.resolveCallSettings(options)

    if (this.options.stream === false) {
      baseModel = wrapLanguageModel({
        model: baseModel,
        middleware: simulateStreamingMiddleware(),
      })
    }

    const retryableStatusAttempt = (context: RetryContext<LanguageModelV3>) => {
      if (isErrorAttempt(context.current)) {
        const { error } = context.current
        if (isRetryableStatusError(error)) {
          return {
            model: baseModel,
            maxAttempts: RETRY_CONFIG.MAX_ATTEMPTS,
            delay: RETRY_CONFIG.INITIAL_DELAY_MS,
            backoffFactor: RETRY_CONFIG.BACKOFF_FACTOR,
          }
        }
      }
      return undefined
    }

    const model = createRetryable({
      model: baseModel,
      retries: [
        this.templateKwargsRejectionRetry(callSettings, baseModel),
        this.effortRejectionRetry(callSettings, baseModel),
        retryableStatusAttempt,
      ],
      onError: (context) => {
        if (isErrorAttempt(context.current)) {
          const { error } = context.current
          const errorMessage = error instanceof Error ? error.message : String(error)
          console.debug(`[ai-retry] Error on attempt ${context.attempts.length}:`, errorMessage)
        }
      },
      onRetry: (context) => {
        const attemptNumber = context.attempts.length + 1
        const lastError = context.attempts[context.attempts.length - 1]
        const errorMessage =
          lastError && 'error' in lastError
            ? lastError.error instanceof Error
              ? lastError.error.message
              : String(lastError.error)
            : 'Unknown error'

        console.debug(`[ai-retry] Retrying attempt ${attemptNumber}/${RETRY_CONFIG.MAX_ATTEMPTS}`)

        options.onStatusChange?.({
          type: 'retrying',
          attempt: attemptNumber,
          maxAttempts: RETRY_CONFIG.MAX_ATTEMPTS,
          error: errorMessage,
        })
      },
    })

    try {
      const result = await this.handleStreamingCompletion(model, coreMessages, options, callSettings)
      options.onStatusChange?.(null)
      return result
    } catch (error) {
      options.onStatusChange?.(null)
      throw error
    }
  }
}
