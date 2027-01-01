import { SourceSchema } from '../sources'
import type { LanguageModelUsage } from 'ai'
import { z } from 'zod'
import { ArtifactSchema } from '../artifacts'
import { ChatMapSchema } from '../doc-maps'
import { THINKING_LEVELS } from '../models/thinking'
import { SessionSettingsSchema } from '../types/settings'
import { ModelProviderEnum } from './provider'

// Re-export for backward compatibility
export { ModelProviderEnum } from './provider'

// Token cache key schema
export const TokenCacheKeySchema = z.enum(['default', 'deepseek', 'default_preview', 'deepseek_preview'])
export type TokenCacheKey = z.infer<typeof TokenCacheKeySchema>

// Export the enum values directly for easy access
export const TOKEN_CACHE_KEYS = TokenCacheKeySchema.enum

// Token count map schema - use passthrough to allow any string keys for backward compatibility
export const TokenCountMapSchema = z.record(z.string(), z.number())

export type TokenCountMap = z.infer<typeof TokenCountMapSchema>

// Token calculated at schema - timestamp for each tokenizer type
export const TokenCalculatedAtSchema = z
  .object({
    default: z.number().optional(),
    deepseek: z.number().optional(),
    default_preview: z.number().optional(),
    deepseek_preview: z.number().optional(),
  })
  .optional()

export type TokenCalculatedAt = z.infer<typeof TokenCalculatedAtSchema>

// Search result schemas
export const SearchResultItemSchema = z.object({
  title: z.string(),
  link: z.string(),
  snippet: z.string(),
})

export const SearchResultSchema = z.object({
  items: z.array(SearchResultItemSchema),
})

// Message file schemas
export const MessageFileSchema = z.object({
  id: z.string(),
  name: z.string(),
  fileType: z.string(),
  parserType: z.string().optional(),
  url: z.string().optional(),
  storageKey: z.string().optional(),
  localPath: z.string().optional(),
  chatboxAIFileUUID: z.string().optional(),
  ragMode: z.enum(['inline', 'session-retrieval']).optional(),
  sessionAttachmentId: z.number().optional(),
  sessionAttachmentAvailability: z.enum(['allowed', 'blocked']).optional(),
  sessionAttachmentIndexStatus: z.enum(['pending', 'indexing', 'ready', 'failed']).optional(),
  sessionAttachmentBlockedReason: z.string().optional(),
  sessionAttachmentWarningReason: z.string().optional(),
  sessionAttachmentStatus: z.enum(['pending', 'indexing', 'ready', 'failed']).optional(),
  sessionAttachmentChunkCount: z.number().optional(),
  sessionAttachmentIndexingStage: z.enum(['queued', 'chunking', 'embedding', 'finalizing', 'ready']).optional(),
  sessionAttachmentTotalChunks: z.number().optional(),
  sessionAttachmentEmbeddedChunks: z.number().optional(),
  tokenCountMap: TokenCountMapSchema.optional().catch(undefined),
  tokenCalculatedAt: TokenCalculatedAtSchema,
  lineCount: z.number().optional(),
  byteLength: z.number().optional(),
})

export const MessageLinkSchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  storageKey: z.string().optional(),
  chatboxAILinkUUID: z.string().optional(),
  tokenCountMap: TokenCountMapSchema.optional(),
  tokenCalculatedAt: TokenCalculatedAtSchema,
  lineCount: z.number().optional(),
  byteLength: z.number().optional(),
})

export const MessagePictureSchema = z.object({
  url: z.string().optional(),
  storageKey: z.string().optional(),
  loading: z.boolean().optional(),
})

export const MessageRoleEnum = {
  System: 'system',
  User: 'user',
  Assistant: 'assistant',
  Tool: 'tool',
} as const

export type MessageRole = (typeof MessageRoleEnum)[keyof typeof MessageRoleEnum]

// Message content part schemas
export const MessageTextPartSchema = z.object({
  type: z.literal('text'),
  text: z.string(),
})

export const MessageImagePartSchema = z.object({
  type: z.literal('image'),
  storageKey: z.string(),
  ocrResult: z.string().optional(),
})

export const MessageInfoPartSchema = z.object({
  type: z.literal('info'),
  text: z.string(),
  values: z.record(z.string(), z.unknown()).optional(),
})

export const MessageReasoningPartSchema = z.object({
  type: z.literal('reasoning'),
  text: z.string(),
  startTime: z.number().optional(),
  duration: z.number().optional(),
})

export const MessageToolCallPartSchema = z.object({
  type: z.literal('tool-call'),
  state: z.enum(['call', 'result', 'error']),
  toolCallId: z.string(),
  toolName: z.string(),
  args: z.unknown(),
  result: z.unknown().optional(),
  /** the shorter name the model gave to call_tool: its call goes back to it word for word (see shared/tools-on-demand.ts) */
  calledAs: z.string().optional(),
})

export const MessageContentPartSchema = z.discriminatedUnion('type', [
  MessageTextPartSchema,
  MessageImagePartSchema,
  MessageInfoPartSchema,
  MessageReasoningPartSchema,
  MessageToolCallPartSchema,
])

export const MessageContentPartsSchema = z.array(MessageContentPartSchema)

export const StreamTextResultSchema = z.object({
  contentParts: MessageContentPartsSchema,
  reasoningContent: z.string().optional(),
  usage: z.custom<LanguageModelUsage>().optional(),
  finishReason: z.string().optional(),
})

// Tool and provider schemas
export const ToolUseScopeSchema = z.enum(['web-browsing', 'knowledge-base', 'read-file'])

export const ModelProviderSchema = z.union([z.nativeEnum(ModelProviderEnum), z.string()])

// Message status schemas
export const MessageStatusSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('sending_file'),
    mode: z.enum(['local', 'advanced']).optional(),
  }),
  z.object({
    type: z.literal('loading_webpage'),
    mode: z.enum(['local', 'advanced']).optional(),
  }),
  z.object({
    type: z.literal('retrying'),
    attempt: z.number(),
    maxAttempts: z.number(),
    error: z.string().optional(),
  }),
])

// Main Message schema
// Define a custom function type for cancel
const CancelFunctionSchema = z.custom<(() => void) | undefined>(
  (val) => val === undefined || typeof val === 'function',
  { message: 'Must be a function or undefined' }
)

const AnswerCostSchema = z.object({
  usd: z.number(),
  fresh: z.number().optional(),
  cached: z.number().optional(),
  output: z.number().optional(),
  uncached: z.number().optional(),
  tokens: z
    .object({ input: z.number(), cached: z.number(), written: z.number(), output: z.number(), reasoning: z.number() })
    .optional(),
  helpers: z.number().optional(),
  helperCalls: z.number().optional(),
  exact: z.boolean().optional(),
  peak: z.boolean().optional(),
  price: z.object({ input: z.number(), output: z.number() }).optional(),
  none: z.enum(['free', 'subscription', 'unknown']).optional(),
  cut: z.boolean().optional(),
})

const MessageUsageSchema = z.object({
  inputTokens: z.number().optional().catch(undefined),
  /**
  The number of output (completion) tokens used.
     */
  outputTokens: z.number().optional().catch(undefined),
  /**
  The total number of tokens as reported by the provider.
  This number might be different from the sum of `inputTokens` and `outputTokens`
  and e.g. include reasoning tokens or other overhead.
     */
  totalTokens: z.number().optional().catch(undefined),
  /**
  The number of reasoning tokens used.
     */
  reasoningTokens: z.number().optional().catch(undefined),
  /**
  The number of cached input tokens.
     */
  cachedInputTokens: z.number().optional().catch(undefined),
})

// Rebox: a skill of a copilot (see shared/skills.ts): instructions the model loads on demand
export const SkillScriptSchema = z.object({
  name: z.string(),
  description: z.string(),
  args: z
    .array(
      z.object({
        name: z.string(),
        description: z.string(),
        type: z.enum(['string', 'number', 'boolean', 'json']).catch('string'),
        required: z.boolean().optional(),
      })
    )
    .optional(),
  code: z.string(),
  runtime: z.enum(['node', 'python', 'shell', 'powershell']).optional().catch(undefined),
  workdir: z.enum(['temp', 'folder']).optional().catch(undefined),
})
export const SkillSchema = z.object({
  name: z.string(),
  description: z.string(),
  content: z.string(),
  scripts: z.array(SkillScriptSchema).optional().catch(undefined),
})

// Rebox: how a chat from a copilot starts (see shared/starter.ts)
export const StarterSchema = z.object({
  greeting: z.string().optional(),
  template: z.string().optional(),
  actions: z.array(z.object({ label: z.string(), text: z.string(), send: z.boolean().optional() })).optional(),
})

// Rebox: a copilot called for one message with `/` (see renderer/packages/copilot-call.ts); a snapshot, so that
// regenerating the answer gives the same result after the copilot has been edited or deleted
export const CopilotCallSchema = z.object({
  id: z.string(),
  name: z.string(),
  prompt: z.string(),
  profile: z
    .object({
      provider: z.string().optional(),
      modelId: z.string().optional(),
      thinkingLevel: z.enum(THINKING_LEVELS).optional().catch(undefined),
      temperature: z.number().optional(),
      webBrowsing: z.boolean().optional(),
      knowledgeBases: z.array(z.object({ id: z.number(), name: z.string() })).optional(),
      zimBooks: z
        .array(
          z.object({ id: z.string(), title: z.string(), language: z.string().optional(), date: z.string().optional() })
        )
        .optional(),
      chatMemory: z.enum(['off', 'chat', 'all']).optional().catch(undefined),
      mcpServers: z.array(z.string()).optional(),
    })
    .optional()
    .catch(undefined),
  skills: z.array(SkillSchema).optional().catch(undefined),
})

export const RequestSummarySchema = z.object({
  messages: z.number(),
  /** messages of the chapter that did not go */
  leftOut: z.number(),
  /** the earlier part went as the summary of a compaction */
  summarized: z.boolean().optional(),
  /** messages of the previous chapter that went along */
  carried: z.number().optional(),
  files: z.array(z.object({ name: z.string(), how: z.enum(['whole', 'beginning', 'search']) })),
  recall: z.array(z.object({ kind: z.enum(['chat', 'this', 'note']), title: z.string(), ref: z.string().optional() })),
  /** results of earlier tool calls that went as a note or cut */
  shortenedResults: z.number(),
  /** earlier tool calls that did not go */
  leftOutCalls: z.number(),
  tools: z.number(),
  /** the groups they are of: tool servers, the web, the knowledge base (see shared/tool-servers.ts) */
  servers: z.array(z.string()).optional(),
  /** their descriptions came on request (see shared/tools-on-demand.ts): the chat goes on in the same way */
  onDemand: z.boolean().optional(),
  webSearch: z.boolean(),
  /** `tail`: of standing and once, what stands at the end for one turn; the rest is the tools, in front */
  tokens: z.object({
    conversation: z.number(),
    standing: z.number(),
    once: z.number(),
    tail: z.number().optional(),
  }),
})
export type RequestSummary = z.infer<typeof RequestSummarySchema>

export const MessageSchema = z.object({
  id: z.string(),
  role: z.nativeEnum(MessageRoleEnum),
  name: z.string().optional(),
  cancel: CancelFunctionSchema.optional(),
  generating: z.boolean().optional(),
  aiProvider: z.union([ModelProviderSchema, z.string()]).optional(),
  model: z.string().optional(),
  style: z.string().optional(),
  files: z.array(MessageFileSchema).optional(),
  links: z.array(MessageLinkSchema).optional(),
  reasoningContent: z.string().optional().describe('deprecated, moved to contentParts'),
  contentParts: MessageContentPartsSchema,
  isStreamingMode: z.boolean().optional(),
  errorCode: z.number().optional(),
  error: z.string().optional(),
  errorExtra: z.record(z.string(), z.unknown()).optional(),
  status: z.array(MessageStatusSchema).optional(),
  wordCount: z.number().optional(),
  tokenCount: z.number().optional(), // output token count
  tokensUsed: z.number().optional(), // deprecated, use `usage` instead
  usage: MessageUsageSchema.optional().catch(undefined),
  // Rebox: on an answer, what it cost by the prices of its moment (see shared/spending.ts)
  cost: AnswerCostSchema.optional().catch(undefined),
  timestamp: z.number().optional(),
  firstTokenLatency: z.number().optional(),
  finishReason: z.string().optional(),
  tokenCountMap: TokenCountMapSchema.optional(), // estimate token count as input
  tokenCalculatedAt: TokenCalculatedAtSchema,
  // Rebox: on an answer, the tokens of what every request holds besides the conversation (see shared/context/request-overhead.ts)
  requestOverhead: z.number().optional(),
  // Rebox: ...and the key of the setup it was measured with (requestSetupKey there)
  requestSetup: z.string().optional(),
  // Rebox: on an answer, what its request held, in numbers and names (see shared/request-summary.ts)
  seen: RequestSummarySchema.optional().catch(undefined),
  // Rebox: on an answer, the sources it names that were found for an earlier one (see shared/sources.ts)
  sources: z.array(SourceSchema).optional().catch(undefined),
  updatedAt: z.number().optional(),
  isSummary: z.boolean().optional(), // Marks message as a compaction summary
  // Rebox: on a user message, the answer to it gets a second pass (a fresh run checks the draft, see shared/second-pass.ts)
  secondPass: z.boolean().optional(),
  // Rebox: on a user message, it came from the linked Telegram account (see shared/telegram.ts); `restricted`: the answer runs without Shell and file changes
  telegram: z.object({ restricted: z.boolean(), prompt: z.string().optional() }).optional(),
  // Rebox: on an answer (or a task's result), it was sent to the linked Telegram account too (see shared/telegram-tag.ts)
  sentToTelegram: z.boolean().optional(),
  // Rebox: on a user message, it came through the local API (see shared/local-api.ts); `restricted`: the answer runs without Shell and file changes
  api: z.object({ restricted: z.boolean(), client: z.string().optional() }).optional(),
  // Rebox: on a user message, it was sent by a scheduled task (see shared/tasks.ts); `restricted` as for Telegram
  // `event`: sent by a reaction to an event (see shared/reactions.ts); not `trusted`: the answer runs without the notes
  scheduled: z
    .object({
      taskId: z.string(),
      taskName: z.string(),
      restricted: z.boolean(),
      prompt: z.string().optional(),
      event: z.object({ trusted: z.boolean() }).optional(),
    })
    .optional(),
  // Rebox: on a user message, what was found automatically in the user's other chats and notes for it (see shared/recall.ts)
  recall: z
    .object({
      hits: z.array(
        z.discriminatedUnion('kind', [
          z.object({
            kind: z.literal('chat'),
            chat: z.string(),
            chatId: z.string(),
            chapter: z.number().optional(),
            n: z.number(),
            role: z.string(),
            date: z.string().optional(),
            snippet: z.string(),
          }),
          z.object({
            kind: z.literal('this'),
            chapter: z.number().optional(),
            n: z.number(),
            role: z.string(),
            snippet: z.string(),
          }),
          z.object({
            kind: z.literal('note'),
            id: z.string(),
            date: z.string(),
            chat: z.string().optional(),
            snippet: z.string(),
          }),
        ])
      ),
    })
    .optional()
    .catch(undefined),
  // Rebox: on a user message, the answer to it is given by this copilot (called with `/`), for this message only
  copilotCall: CopilotCallSchema.optional().catch(undefined),
})

// Compaction point schema (for context management)
export const CompactionPointSchema = z.object({
  summaryMessageId: z.string(),
  boundaryMessageId: z.string(),
  createdAt: z.number(),
})

// Session schemas
export const SessionTypeSchema = z.enum(['chat', 'picture', 'guide'])

export const MessageForkListSchema = z.object({
  id: z.string(),
  messages: z.array(MessageSchema),
})

export const MessageForkSchema = z.object({
  position: z.number(),
  lists: z.array(MessageForkListSchema),
  createdAt: z.number(),
})

export const SessionThreadSchema = z.object({
  id: z.string(),
  name: z.string(),
  messages: z.array(MessageSchema),
  createdAt: z.number(),
  compactionPoints: z.array(CompactionPointSchema).optional(),
})

// Image source schema
export const ImageSourceSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('url'), url: z.string() }),
  z.object({ type: z.literal('storage-key'), storageKey: z.string() }),
])

export const SessionSchema = z.object({
  id: z.string(),
  type: SessionTypeSchema.optional(),
  name: z.string(),
  picUrl: z.string().optional(),
  messages: z.array(MessageSchema),
  starred: z.boolean().optional(),
  // Rebox: the chat holds messages that came from or went to Telegram: it has the tag #telegram (see shared/telegram-tag.ts)
  hasTelegram: z.boolean().optional(),
  // Rebox: a book (EPUB) attached to the chat: the model gets tools to look in it (see toolsets/book.ts)
  book: z.object({ path: z.string(), title: z.string(), author: z.string() }).optional(),
  hidden: z.boolean().optional(), // Hidden from session list (e.g., migrated picture sessions)
  // Rebox: documents the model made for the chat (Core server), shown in the panel next to it
  artifacts: z.array(ArtifactSchema).optional().catch(undefined),
  // Rebox: maps of long attachments the model wrote (Core), kept with the chat (see shared/doc-maps.ts)
  docMaps: z.array(ChatMapSchema).optional().catch(undefined),
  createdByApi: z.boolean().optional(), // Rebox: made through the local API, which may then delete it again
  copilotId: z.string().optional(),
  // Rebox: the skills of the copilot the chat was started from, as they were then (see shared/skills.ts)
  skills: z.array(SkillSchema).optional().catch(undefined),
  // Rebox: the quick actions (and greeting) of the copilot the chat was started from, as they were then
  starter: StarterSchema.optional().catch(undefined),
  assistantAvatarKey: z.string().optional(),
  backgroundImage: ImageSourceSchema.optional(),
  settings: SessionSettingsSchema.optional(),
  threads: z.array(SessionThreadSchema).optional(),
  threadName: z.string().optional(),
  messageForksHash: z.record(z.string(), MessageForkSchema).optional(),
  compactionPoints: z.array(CompactionPointSchema).optional(),
})

export const SessionMetaSchema = SessionSchema.pick({
  id: true,
  name: true,
  hasTelegram: true,
  starred: true,
  hidden: true,
  assistantAvatarKey: true,
  picUrl: true,
  backgroundImage: true,
  type: true,
})

export const SessionMetaRecordSchema = SessionMetaSchema.extend({
  sortOrder: z.number(),
  createdAt: z.number(),
})

export const SessionMetaPageSchema = z.object({
  items: z.array(SessionMetaRecordSchema),
  nextCursor: z.number().nullable(),
  total: z.number(),
})

export const SessionThreadBriefSchema = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.number().optional(),
  createdAtLabel: z.string().optional(),
  firstMessageId: z.string(),
  messageCount: z.number(),
})

// Export types inferred from schemas
export type SearchResultItem = z.infer<typeof SearchResultItemSchema>
export type SearchResult = z.infer<typeof SearchResultSchema>
export type MessageFile = z.infer<typeof MessageFileSchema>
export type MessageLink = z.infer<typeof MessageLinkSchema>
export type MessagePicture = z.infer<typeof MessagePictureSchema>
export type MessageTextPart = z.infer<typeof MessageTextPartSchema>
export type MessageImagePart = z.infer<typeof MessageImagePartSchema>
export type MessageInfoPart = z.infer<typeof MessageInfoPartSchema>
export type MessageReasoningPart = z.infer<typeof MessageReasoningPartSchema>
export type MessageToolCallPart<Args = unknown, Result = unknown> = z.infer<typeof MessageToolCallPartSchema> & {
  args: Args
  result?: Result
}
export type MessageContentParts = z.infer<typeof MessageContentPartsSchema>
export type StreamTextResult = z.infer<typeof StreamTextResultSchema>
export type ToolUseScope = z.infer<typeof ToolUseScopeSchema>
export type ModelProvider = z.infer<typeof ModelProviderSchema>
export type MessageStatus = z.infer<typeof MessageStatusSchema>
export type Message = z.infer<typeof MessageSchema>
export type SessionType = z.infer<typeof SessionTypeSchema>
export type CompactionPoint = z.infer<typeof CompactionPointSchema>
export type Session = z.infer<typeof SessionSchema>
export type SessionMeta = z.infer<typeof SessionMetaSchema>
export type SessionMetaRecord = z.infer<typeof SessionMetaRecordSchema>
export type SessionMetaPage = z.infer<typeof SessionMetaPageSchema>
export type SessionThread = z.infer<typeof SessionThreadSchema>
export type SessionThreadBrief = z.infer<typeof SessionThreadBriefSchema>
