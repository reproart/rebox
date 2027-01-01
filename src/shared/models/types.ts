import type { ModelMessage, TextStreamPart, ToolSet } from 'ai'
import {
  type MessageContentParts,
  type MessageStatus,
  type ProviderOptions,
  ProviderOptionsSchema,
  type StreamTextResult,
  type ToolUseScope,
} from 'src/shared/types'
import { z } from 'zod'
import { THINKING_LEVELS, type ThinkingLevel } from './thinking'

export interface ModelInterface {
  name: string
  modelId: string
  isSupportVision(): boolean
  /** the provider takes a picture inside a tool's result (Anthropic, Gemini, OpenAI Responses); the others get a note */
  isSupportToolResultMedia?(): boolean
  isSupportToolUse(scope?: ToolUseScope): boolean
  isSupportSystemMessage(): boolean
  chat: (messages: ModelMessage[], options: CallChatCompletionOptions) => Promise<StreamTextResult>
  chatStream: (messages: ModelMessage[], options: ChatStreamOptions) => AsyncGenerator<ModelStreamPart>
  paint: (
    params: {
      prompt: string
      images?: { imageUrl: string }[]
      num: number
      aspectRatio?: string
    },
    signal?: AbortSignal,
    callback?: (picBase64: string) => void | Promise<void>
  ) => Promise<string[]>
}

export const CallChatCompletionOptionsSchema = z.object({
  sessionId: z.string().optional(),
  signal: z.instanceof(AbortSignal).optional(),
  onResultChange: z.custom<OnResultChange>().optional(),
  tools: z.custom<ToolSet>().optional(),
  providerOptions: ProviderOptionsSchema.optional(),
  thinkingLevel: z.enum(THINKING_LEVELS).optional(),
})

export interface CallChatCompletionOptions<Tools extends ToolSet = ToolSet> {
  sessionId?: string
  signal?: AbortSignal
  onResultChange?: OnResultChange
  onStatusChange?: OnStatusChange
  tools?: Tools
  providerOptions?: ProviderOptions
  /** unified reasoning level; auto/undefined sends nothing */
  thinkingLevel?: ThinkingLevel
  maxSteps?: number
  /** whom the cost of this call goes to (renderer/packages/spending); the model only hands it on */
  meter?: unknown
}

export interface ResultChange {
  // webBrowsing?: MessageWebBrowsing
  // reasoningContent?: string
  // toolCalls?: MessageToolCalls
  contentParts?: MessageContentParts
  tokenCount?: number // 当前消息的 token 数量
  tokensUsed?: number // 生成当前消息的 token 使用量
}

export type OnResultChangeWithCancel = (data: ResultChange & { cancel?: () => void }) => void
export type OnResultChange = (data: ResultChange) => void
export type OnStatusChange = (status: MessageStatus | null) => void

// New types for chatStream() API
export interface ChatStreamOptions {
  sessionId?: string
  signal?: AbortSignal
  tools?: ToolSet
  providerOptions?: ProviderOptions
  thinkingLevel?: ThinkingLevel
  maxSteps?: number
  meter?: unknown
}

export type ModelStatus = MessageStatus

// ModelStreamPart extends AI SDK's TextStreamPart with custom status events
export type ModelStreamPart<T extends ToolSet = ToolSet> = TextStreamPart<T> | { type: 'status'; status: MessageStatus }
