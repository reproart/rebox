import { z } from 'zod'
import { THINKING_LEVELS } from '../models/thinking'
import { ModelProviderEnum, ModelProviderType } from './provider'

// Re-export for backward compatibility
export { ModelProviderType } from './provider'

// ===== Document Parser Types =====

/**
 * Document parser service type
 * - none: No parsing service, only supports basic text files (mobile/web default)
 * - local: Local parsing using built-in libraries (desktop default)
 * - chatbox-ai: Chatbox cloud parsing service (requires login, consumes compute points)
 * - mineru: Third-party MinerU parsing service (desktop only)
 */
export type DocumentParserType = 'none' | 'local' | 'mineru'

export const DocumentParserConfigSchema = z.object({
  // Rebox: 'chatbox-ai' (cloud parsing with a Chatbox license) is gone; a saved one becomes local
  type: z.enum(['none', 'local', 'mineru']).catch('local'),
  mineru: z
    .object({
      apiToken: z.string(),
    })
    .optional(),
})

export type DocumentParserConfig = z.infer<typeof DocumentParserConfigSchema>

export const DEFAULT_DOCUMENT_PARSER_CONFIG: DocumentParserConfig = {
  type: 'local',
}

export const ProviderModelInfoSchema = z.object({
  modelId: z.string(),
  type: z.enum(['chat', 'embedding', 'rerank', 'image']).optional().catch(undefined),
  apiStyle: z.enum(['google', 'openai', 'openai-responses', 'anthropic']).optional().catch(undefined),
  nickname: z.string().optional().catch(undefined),
  labels: z.array(z.string()).optional().catch([]),
  capabilities: z
    .array(z.enum(['vision', 'reasoning', 'tool_use', 'web_search']))
    .optional()
    .catch([]),
  contextWindow: z.number().optional().catch(undefined),
  maxOutput: z.number().optional().catch(undefined),
  /** what the user says it costs, in dollars for a million tokens; before the catalogue's price (see shared/spending.ts) */
  price: z
    .object({ input: z.number(), output: z.number(), cacheRead: z.number().optional() })
    .optional()
    .catch(undefined),
})

export const OAuthCredentialsSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string().optional().catch(undefined),
  expiresAt: z.number().optional().catch(undefined),
  extra: z.record(z.string(), z.unknown()).optional().catch(undefined),
})

export const ProviderSettingsSchema = z.object({
  apiKey: z.string().optional().catch(undefined),
  apiHost: z.string().optional().catch(undefined),
  apiPath: z.string().optional().catch(undefined),
  models: z.array(ProviderModelInfoSchema).optional().catch(undefined),
  excludedModels: z.array(z.string()).optional().catch(undefined),
  useProxy: z.boolean().optional().catch(undefined),

  // oauth
  oauth: OAuthCredentialsSchema.optional().catch(undefined),
  /** Which auth method is active: 'apikey' (default) or 'oauth' */
  activeAuthMode: z.enum(['apikey', 'oauth']).optional().catch(undefined),

  // azure
  endpoint: z.string().optional().catch(undefined),
  deploymentName: z.string().optional().catch(undefined),
  dalleDeploymentName: z.string().optional().catch(undefined),
  apiVersion: z.string().optional().catch(undefined),

  // credentials (e.g. AWS Bedrock)
  accessKey: z.string().optional().catch(undefined),
  secretKey: z.string().optional().catch(undefined),
  sessionToken: z.string().optional().catch(undefined),
  region: z.string().optional().catch(undefined),
})

const BuiltinProviderBaseInfoSchema = z.object({
  id: z.nativeEnum(ModelProviderEnum),
  name: z.string(),
  type: z.nativeEnum(ModelProviderType).catch(ModelProviderType.OpenAI),
  isCustom: z.literal(false).optional().catch(undefined),
  description: z.string().optional().catch(undefined),
  urls: z
    .object({
      website: z.string().nullish(),
      apiKey: z.string().nullish(),
      docs: z.string().nullish(),
      models: z.string().nullish(),
    })
    .optional()
    .catch(undefined),
  defaultSettings: ProviderSettingsSchema.optional().catch(undefined),
})

const CustomProviderBaseInfoSchema = BuiltinProviderBaseInfoSchema.extend({
  id: z.string(),
  iconUrl: z.string().optional().catch(undefined),
  isCustom: z.literal(true),
})

const ProviderBaseInfoSchema = z.discriminatedUnion('isCustom', [
  BuiltinProviderBaseInfoSchema,
  CustomProviderBaseInfoSchema,
])

const ClaudeParamsSchema = z.object({
  thinking: z.object({
    type: z.enum(['enabled', 'disabled']).default('enabled'),
    budgetTokens: z.number().catch(1024),
  }),
})

const OpenAIParamsSchema = z.object({
  reasoningEffort: z.enum(['low', 'medium', 'high']).optional().catch(undefined),
})

const GoogleParamsSchema = z.object({
  thinkingConfig: z.object({
    thinkingBudget: z.number().optional().catch(undefined),
    thinkingLevel: z.enum(['minimal', 'low', 'medium', 'high']).optional().catch(undefined),
    includeThoughts: z.boolean().catch(true),
  }),
})

export const ProviderOptionsSchema = z.object({
  claude: ClaudeParamsSchema.optional(),
  openai: OpenAIParamsSchema.optional(),
  google: GoogleParamsSchema.optional(),
})

// NOTICE: Global settings is for new session default settings, set to session when session created, changes will not affect existing sessions
export const GlobalSessionSettingsSchema = z.object({
  maxContextMessageCount: z.number().optional().catch(undefined),
  temperature: z.number().optional().catch(undefined),
  topP: z.number().optional().catch(undefined),
  maxTokens: z.number().optional().catch(undefined),
  stream: z.boolean().optional().catch(true),
  // unified reasoning level (see models/thinking.ts); auto/undefined = the model's default
  thinkingLevel: z.enum(THINKING_LEVELS).optional().catch(undefined),
})

export const SessionSettingsSchema = GlobalSessionSettingsSchema.extend({
  provider: z.string().optional().catch(undefined),
  modelId: z.string().optional().catch(undefined),
  dalleStyle: z.enum(['vivid', 'natural']).optional().catch('vivid'),
  imageGenerateNum: z.number().optional().catch(1),
  providerOptions: ProviderOptionsSchema.optional().catch(undefined),
  autoCompaction: z.boolean().optional().catch(undefined),
  // Rebox: set by a copilot's profile (see CopilotProfile): what the model may look up of earlier conversations,
  // and the tool servers (by id) this chat uses; unset: as the app's settings say
  chatMemory: z.enum(['off', 'chat', 'all']).optional().catch(undefined),
  mcpServers: z.array(z.string()).optional().catch(undefined),
  // the descriptions of the tools come on request in this chat; unset: as it began, or as the app's settings say
  toolsOnDemand: z.boolean().optional().catch(undefined),
})

const UnifiedTokenUsageDetailSchema = z.object({
  type: z.string(), // "plan" | "trial" | "invitation_reward" | ... (more types in future)
  token_usage: z.number(),
  token_limit: z.number(),
  expires_at: z.string().nullish(),
})

const ChatboxAILicenseDetailSchema = z.object({
  type: z.enum(['chatboxai-3.5', 'chatboxai-4']).optional(),
  name: z.string(),
  status: z.string().optional(),
  defaultModel: z.enum(['chatboxai-3.5', 'chatboxai-4']).optional(),
  remaining_quota_35: z.number(),
  remaining_quota_4: z.number(),
  remaining_quota_image: z.number(),
  image_used_count: z.number(),
  image_total_quota: z.number(),
  plan_image_limit: z.number(),
  token_refreshed_time: z.string(),
  token_next_refresh_time: z.string().optional(),
  token_expire_time: z.string().nullish(),
  remaining_quota_unified: z.number(),
  expansion_pack_limit: z.number(),
  expansion_pack_usage: z.number(),
  unified_token_usage: z.number(),
  unified_token_limit: z.number(),
  unified_token_usage_details: z.array(UnifiedTokenUsageDetailSchema).default([]),
  aggregated_reward_details: UnifiedTokenUsageDetailSchema.default({
    type: 'reward',
    token_usage: 0,
    token_limit: 0,
    expires_at: null,
  }),
  key: z.string().optional(),
  price_type: z.string().optional(),
  order_type: z.string().optional(),
  utm_source: z.string().optional(),
  expires_at: z.string().optional(),
  recurring_canceled: z.boolean().nullish(),
  payment_type: z.string().optional(),
})

export const shortcutSendValues = [
  '',
  'Enter',
  'Ctrl+Enter',
  'Command+Enter',
  'Shift+Enter',
  'Ctrl+Shift+Enter',
  'CommandOrControl+Enter',
]
const ShortcutSendValueSchema = z.enum(shortcutSendValues as [string, ...string[]])

export const shortcutToggleWindowValues = ['', 'Alt+`', 'Alt+Space', 'Ctrl+Alt+Space', 'Ctrl+Space']
const ShortcutToggleWindowValueSchema = z.enum(shortcutToggleWindowValues as [string, ...string[]])

const ShortcutSettingSchema = z.object({
  quickToggle: ShortcutToggleWindowValueSchema,
  inputBoxFocus: z.string(),
  inputBoxWebBrowsingMode: z.string(),
  newChat: z.string(),
  newPictureChat: z.string(),
  sessionListNavNext: z.string(),
  sessionListNavPrev: z.string(),
  sessionListNavTargetIndex: z.string(),
  dialogOpenSearch: z.string(),
  optionNavUp: z.string(),
  optionNavDown: z.string(),
  optionSelect: z.string(),
  inputBoxSendMessage: ShortcutSendValueSchema,
  inputBoxSendMessageWithoutResponse: ShortcutSendValueSchema,
})

const ExtensionSettingsSchema = z.object({
  webSearch: z.object({
    provider: z.enum(['bing', 'tavily', 'bocha', 'querit', 'deepseek', 'brave']).catch('bing'),
    /** who reads pages for parse_link: this app (desktop only) or the search provider's API (Tavily, DeepSeek) */
    /** open pages that need JavaScript, or refuse plain downloads, in a hidden browser window */
    renderJsPages: z.boolean().catch(true),
    pageReader: z.enum(['local', 'provider']).catch('local'),
    tavilyApiKey: z.string().optional(),
    deepseekApiKey: z.string().optional(),
    braveApiKey: z.string().optional(),
    bochaApiKey: z.string().optional(),
    queritApiKey: z.string().optional(),
    queritMaxResults: z.number().optional(),
    queritTimeRange: z.string().nullable().optional(),
  }),
  knowledgeBase: z
    .object({
      /** bring folders connected to a knowledge base up to date at start and when it is opened (default: yes) */
      autoUpdateFolders: z.boolean().optional(),
      /** follow changes in the connected folders while the app runs (default: no) */
      watchFolders: z.boolean().optional(),
      models: z.object({
        embedding: z
          .object({
            modelId: z.string(),
            providerId: z.string(),
          })
          .nullable()
          .optional(),
        rerank: z
          .object({
            modelId: z.string(),
            providerId: z.string(),
          })
          .nullable()
          .optional(),
      }),
    })
    .optional(),
  // Document parser configuration for global default
  documentParser: DocumentParserConfigSchema.optional(),
})

const MCPTransportConfigSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('stdio'),
    command: z.string(),
    args: z.array(z.string()),
    env: z.record(z.string(), z.string()).optional(),
  }),
  z.object({
    type: z.literal('http'),
    url: z.string(),
    headers: z.record(z.string(), z.string()).optional(),
  }),
])

const MCPServerConfigSchema = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  transport: MCPTransportConfigSchema,
})

const MCPSettingsSchema = z.object({
  servers: z.array(MCPServerConfigSchema),
  enabledBuiltinServers: z.array(z.string()),
  // Tool permissions: tools the user chose to "always allow", keyed by server id
  allowedTools: z.record(z.string(), z.array(z.string())).optional().catch(undefined),
  // Rebox: Core's autopilot: the model may make scheduled tasks without asking (limited, see Core in the manual). Default: off
  coreAutopilot: z.boolean().optional().catch(undefined),
  // Rebox: your own MCP servers (by id) whose tools run without asking, and the same for all of them (off by default).
  // Built-in servers never take part: the Files and Shell servers and Core have their own confirmations.
  trustedServers: z.array(z.string()).optional().catch(undefined),
  autoApproveAll: z.boolean().optional().catch(undefined),
  // Run tools the server marks as read-only (readOnlyHint) without asking. Default: true
  autoApproveReadOnly: z.boolean().optional().catch(undefined),
  // Descriptions of the tools on request (see shared/tools-on-demand.ts), for new chats. Default: off
  toolsOnDemand: z.boolean().optional().catch(undefined),
  // Max model steps (tool call rounds) per reply. Default: DEFAULT_MAX_TOOL_STEPS
  maxToolSteps: z.number().int().min(1).max(500).optional().catch(undefined),
  // Built-in Files server (see shared/mcp-files.ts): folders shared with the model; writes still ask for approval
  fileAccess: z
    .object({ folders: z.array(z.string()), allowWrite: z.boolean() })
    .optional()
    .catch(undefined),
  // Folders that were shared before and taken off (newest first), to share them again with one click
  recentFolders: z.array(z.string()).optional().catch(undefined),
  // Docs was on when the folders were switched off: it reads the same folders, and comes back with them
  docsWithFolders: z.boolean().optional().catch(undefined),
})

export const DEFAULT_MAX_TOOL_STEPS = 30

export enum Theme {
  Dark,
  Light,
  System,
}

export const SettingsSchema = GlobalSessionSettingsSchema.extend({
  providers: z.record(z.string(), ProviderSettingsSchema).optional().catch(undefined),
  customProviders: z.array(CustomProviderBaseInfoSchema).optional().catch(undefined),
  favoritedModels: z
    .array(
      z.object({
        provider: z.string(),
        model: z.string(),
      })
    )
    .optional()
    .catch(undefined),

  // default models
  defaultChatModel: z
    .object({
      provider: z.string(),
      model: z.string(),
    })
    .optional()
    .catch(undefined),
  threadNamingModel: z
    .object({
      provider: z.string(),
      model: z.string(),
    })
    .optional()
    .catch(undefined),
  searchTermConstructionModel: z
    .object({
      provider: z.string(),
      model: z.string(),
    })
    .optional()
    .catch(undefined),
  ocrModel: z
    .object({
      provider: z.string(),
      model: z.string(),
    })
    .optional()
    .catch(undefined),
  // Pictures drawn in a chat (Core's draw_picture): the picture model (unset: the first there is), and false: no drawing
  chatPictureModel: z
    .object({
      provider: z.string(),
      model: z.string(),
    })
    .optional()
    .catch(undefined),
  picturesInChat: z.boolean().optional().catch(undefined),
  // Model for the sub-agent the chat hands bulky work to (delegate_task); unset = the chat's model
  agentModel: z
    .object({
      provider: z.string(),
      model: z.string(),
    })
    .optional()
    .catch(undefined),
  // A "My Copilots" entry whose prompt is added to the agent's instructions; unset = the default ones
  agentCopilotId: z.string().optional().catch(undefined),
  // Strong model the chat and the agent consult without the conversation (ask_expert); unset = off
  expertModel: z
    .object({
      provider: z.string(),
      model: z.string(),
    })
    .optional()
    .catch(undefined),
  expert: z
    .object({
      /** calls in any 24 hours; 0 = no limit */
      maxCallsPerDay: z.number().int().min(0).default(20),
      /** show each question in the approval dialog before it is sent */
      confirm: z.boolean().default(false),
    })
    .optional()
    .catch(undefined),

  // chatboxai
  licenseKey: z.string().optional(),
  licenseInstances: z.record(z.string(), z.string()).optional().catch(undefined),
  licenseDetail: ChatboxAILicenseDetailSchema.optional().catch(undefined),
  licensePlanName: z.string().optional(),
  licenseActivationMethod: z.enum(['login', 'manual']).optional(),
  hasExpiredLicense: z.boolean().default(false),
  lastSelectedLicenseByUser: z.record(z.string(), z.string()).optional().catch(undefined),
  // 在 licensekeyview UI中显示/记忆的key，以免用户使用 login 方式后老 key 被清除，他也不记得
  memorizedManualLicenseKey: z.string().optional(),
  chatboxAIDesktopPromptDismissed: z.boolean().default(false),

  // chat settings
  showWordCount: z.boolean().optional().catch(undefined),
  showTokenCount: z.boolean().optional().catch(undefined),
  showTokenUsed: z.boolean().optional().catch(undefined),
  /** what an answer and the chat cost; unset: shown */
  showCost: z.boolean().optional().catch(undefined),
  showModelName: z.boolean().optional().catch(undefined),
  showMessageTimestamp: z.boolean().optional().catch(undefined),
  showFirstTokenLatency: z.boolean().optional().catch(undefined),

  showAvatar: z.boolean().optional().catch(undefined),
  messageLayout: z.enum(['left', 'bubble']).optional().catch(undefined),

  theme: z.nativeEnum(Theme),
  language: z.enum([
    'en',
    'zh-Hans',
    'zh-Hant',
    'ja',
    'ko',
    'ru',
    'de',
    'fr',
    'pt-PT',
    'es',
    'ar',
    'it-IT',
    'sv',
    'nb-NO',
  ]),
  languageInited: z.boolean().optional(),
  fontSize: z.number().catch(14),
  // Offline embedding model (model2vec): folder with vocab.json + embeddings.bin; empty = app's download folder
  localEmbeddings: z.object({ modelDir: z.string().optional() }).optional().catch(undefined),
  // Voice input (Whisper, offline): which model, and the language to expect ('' = detect it)
  voice: z
    .object({
      model: z.enum(['base', 'small']).optional().catch(undefined),
      language: z.string().optional().catch(undefined),
    })
    .optional()
    .catch(undefined),
  // One-time removal of untouched example chats from earlier versions has run
  demoSessionsCleaned: z.boolean().optional().catch(undefined),
  // Font of assistant replies: sans (Inter, same as UI) or serif (Source Serif 4)
  messageFont: z.enum(['sans', 'serif']).optional().catch(undefined),
  spellCheck: z.boolean().optional(),

  startupPage: z.enum(['home', 'session']).optional(),

  // disableQuickToggleShortcut?: boolean // 是否关闭快捷键切换窗口显隐（弃用，为了兼容历史数据，这个字段永远不要使用）

  defaultPrompt: z.string().optional(), // 新会话的默认 prompt

  proxy: z.string().optional(), // 代理地址

  allowReportingAndTracking: z.boolean().optional(), // 是否允许错误报告和事件追踪

  userAvatarKey: z.string().optional(), // 用户头像的 key
  defaultAssistantAvatarKey: z.string().optional(), // 默认助手头像的 key
  backgroundImageKey: z.string().optional(), // 应用背景图片的 key（本地上传）

  enableMarkdownRendering: z.boolean().default(true),
  enableMermaidRendering: z.boolean().default(true),
  enableLaTeXRendering: z.boolean().default(true),
  injectDefaultMetadata: z.boolean().default(true), // 是否注入默认附加元数据（如模型名称、当前日期）
  // Rebox's working rules (sources, checking, computing) at the start of the system message
  workingRules: z.boolean().optional().catch(undefined),
  // Rebox: a hint to the model about tables, diagrams and pictures in answers (default on), and whether
  // pictures from web pages are shown in answers (default on)
  visualHints: z.boolean().optional().catch(undefined),
  // Rebox: the order of the chat list: a chat moves to the top when you write in it ('activity', the default), or
  // stays where it was put by hand ('manual')
  // Rebox: the model may search the user's saved notes (off by default: what it reads goes to the provider)
  notesForModel: z.boolean().optional().catch(undefined),
  // Rebox: with notesForModel, the shared-notes protocol's tools over the notes folder (search_notes, read_note and
  // their block, as a notes adapter is trained with them) instead of the usual notes tools (off by default)
  notesProtocol: z.boolean().optional().catch(undefined),
  // Rebox: the model may see the reader's highlights, with the text around them, in books and documents (off by default)
  highlightsForModel: z.boolean().optional().catch(undefined),
  // Rebox: the reading mode turns the pages by a click on the empty field around the text (on unless set to false)
  readerClickPaging: z.boolean().optional().catch(undefined),
  // Rebox: a folder of .md/.txt files (an iA Writer library...) shown as a second source on the Notes page
  notesFolder: z.string().optional().catch(undefined),
  // Rebox: a folder of EPUB books, listed on the Books page
  booksFolder: z.string().optional().catch(undefined),
  // Rebox: the user's own commands for the model in the note editor (see shared/note-ai.ts)
  noteAiPresets: z
    .array(z.object({ id: z.string(), name: z.string(), instruction: z.string() }))
    .optional()
    .catch(undefined),
  // Rebox: web search is on in new chats (otherwise it is off, except for Chatbox AI); set by the welcome setup
  newChatsWebSearch: z.boolean().optional().catch(undefined),
  chatListSort: z.enum(['activity', 'manual']).optional().catch(undefined),
  webPicturesInAnswers: z.boolean().optional().catch(undefined),
  // Keep large tool results (files read, search hits, MCP output) only for the turn they were
  // produced in ('turn', default) or send them with every later request ('always').
  toolResultsInHistory: z.enum(['turn', 'always']).optional().catch(undefined),
  autoPreviewArtifacts: z.boolean().default(false), // 是否自动展开预览 artifacts
  autoCollapseCodeBlock: z.boolean().default(true), // 是否自动折叠代码块
  pasteLongTextAsAFile: z.boolean().default(true), // 是否将长文本粘贴为文件

  autoGenerateTitle: z.boolean().default(true),

  // What of the user's conversations the model may look up when asked "do you remember…":
  // 'off', 'chat' (this chat: what compaction or the context limit left out) or 'all' (other chats too)
  chatMemory: z.enum(['off', 'chat', 'all']).optional().catch(undefined),
  autoCompaction: z.boolean().default(true),
  compactionThreshold: z.number().min(0.4).max(0.9).default(0.6),
  // how many of the last exchanges (a request and its answer) a compaction leaves word for word; default 2
  compactionKeepExchanges: z.number().int().min(0).max(5).optional().catch(undefined),

  autoLaunch: z.boolean().default(false),
  autoUpdate: z.boolean().default(true), // 是否自动检查更新
  // false: Rebox makes no network requests on its own (update check, model catalog); manual actions still work
  backgroundNetwork: z.boolean().optional().catch(undefined),
  betaUpdate: z.boolean().default(false), // 是否自动检查 beta 更新

  shortcuts: ShortcutSettingSchema,

  extension: ExtensionSettingsSchema,
  mcp: MCPSettingsSchema,
  // ZIM libraries (offline Wikipedia, MedlinePlus…) served by kiwix-serve; see src/main/zim
  zimLibrary: z
    .object({ files: z.array(z.string()) })
    .optional()
    .catch(undefined),
})

// TODO: provider的 base info 和 settings混在一起了，可以考虑像 session settings 和 global settings一样拆开
export type ProviderInfo = (ProviderBaseInfo | CustomProviderBaseInfo) & ProviderSettings

export type SessionSettings = z.infer<typeof SessionSettingsSchema>
export type Settings = z.infer<typeof SettingsSchema>
export type ProviderModelInfo = z.infer<typeof ProviderModelInfoSchema>
export type ProviderBaseInfo = z.infer<typeof ProviderBaseInfoSchema>
export type ProviderSettings = z.infer<typeof ProviderSettingsSchema>
export type BuiltinProviderBaseInfo = z.infer<typeof BuiltinProviderBaseInfoSchema>
export type CustomProviderBaseInfo = z.infer<typeof CustomProviderBaseInfoSchema>
export type ClaudeParams = z.infer<typeof ClaudeParamsSchema>
export type OpenAIParams = z.infer<typeof OpenAIParamsSchema>
export type GoogleParams = z.infer<typeof GoogleParamsSchema>
export type ProviderOptions = z.infer<typeof ProviderOptionsSchema>
export type GlobalSessionSettings = z.infer<typeof GlobalSessionSettingsSchema>
export type ChatboxAILicenseDetail = z.infer<typeof ChatboxAILicenseDetailSchema>
export type UnifiedTokenUsageDetail = z.infer<typeof UnifiedTokenUsageDetailSchema>
export type ShortcutSendValue = z.infer<typeof ShortcutSendValueSchema>
export type ShortcutToggleWindowValue = z.infer<typeof ShortcutToggleWindowValueSchema>
export type ShortcutName = keyof ShortcutSetting
export type ShortcutSetting = z.infer<typeof ShortcutSettingSchema>
export type ExtensionSettings = z.infer<typeof ExtensionSettingsSchema>
export type MCPTransportConfig = z.infer<typeof MCPTransportConfigSchema>
export type MCPServerConfig = z.infer<typeof MCPServerConfigSchema>
export type MCPSettings = z.infer<typeof MCPSettingsSchema>
