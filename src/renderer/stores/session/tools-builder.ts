import { type ChapterHistory, getCompactedHistory, getHiddenHistory } from '@shared/chat-history'
import { DRAW_PICTURE_TOOL } from '@shared/pictures'
import { hasLongToolResults } from '@shared/context/tool-history'
import type { ModelInterface } from '@shared/models/types'
import type { Note } from '@shared/notes'
import type { Skill } from '@shared/skills'
import type { CompactionPoint, Message } from '@shared/types'
import { NEED_WEB_SEARCH_TOOL } from '@shared/web-offer'
import type { ToolSet } from 'ai'
import { mcpController } from '@/packages/mcp/controller'
import { hasLongResultTools } from '@/packages/model-calls/tool-kinds'
import { getAgentToolSet } from '@/packages/model-calls/toolsets/agent'
import { APP_HELP_TOOL, type AppHelpAccess, getAppHelpToolSet } from '@/packages/model-calls/toolsets/app-help'
import { ARTIFACT_TOOLS, type ArtifactsAccess, getArtifactsToolSet } from '@/packages/model-calls/toolsets/artifacts'
import { type AttachedBook, getBookToolSet } from '@/packages/model-calls/toolsets/book'
import { getCalculateToolSet } from '@/packages/model-calls/toolsets/calculate'
import { type ChatMemoryScope, getChatMemoryToolSet } from '@/packages/model-calls/toolsets/chat-history'
import { type DocMapAccess, getDocMapToolSet } from '@/packages/model-calls/toolsets/doc-map'
import { getExpertToolSet } from '@/packages/model-calls/toolsets/expert'
import fileToolSet from '@/packages/model-calls/toolsets/file'
import { createSourceRegistry, type SourceRegistry } from '@shared/sources'
import { getToolSet as getKBToolSet, type SessionKnowledgeBase } from '@/packages/model-calls/toolsets/knowledge-base'
import { getMqttToolSet, MQTT_TOOLS, type MqttAccess } from '@/packages/model-calls/toolsets/mqtt'
import { type FolderNotesAccess, getNotesToolSet } from '@/packages/model-calls/toolsets/notes'
import { getNotesProtocolToolSet } from '@/packages/model-calls/toolsets/notes-protocol'
import { getPicturesToolSet, type PicturesAccess } from '@/packages/model-calls/toolsets/pictures'
import { getReactionsToolSet, REACTION_TOOLS, type ReactionsAccess } from '@/packages/model-calls/toolsets/reactions'
import { getToolSet as getSessionAttachmentRagToolSet } from '@/packages/model-calls/toolsets/session-attachment-rag'
import { getSkillsToolSet, type ScriptRunners, type SystemScriptRunner } from '@/packages/model-calls/toolsets/skills'
import { getTasksToolSet, TASK_TOOLS, type TasksAccess } from '@/packages/model-calls/toolsets/tasks'
import { addToolResultReading } from '@/packages/model-calls/toolsets/tool-results'
import { getToolSetDescription, parseLinkTool, webSearchTool } from '@/packages/model-calls/toolsets/web-search'
import { getWebOfferToolSet } from '@/packages/model-calls/toolsets/web-offer'
import { putOnDemand } from '@/packages/model-calls/toolsets/on-demand'
import { getZimToolSet, type SessionZimBook } from '@/packages/model-calls/toolsets/zim'
import type { Meter } from '@/packages/spending'
import { canReadPages } from '@/packages/web-search'
import platform from '@/platform'
import * as settingActions from '@/stores/settingActions'
import { settingsStore } from '@/stores/settingsStore'

export interface BuildToolsOptions {
  webBrowsing: boolean
  /** web search is off, and the user is there to switch it on: the model may say that it is needed */
  offerWebSearch?: boolean
  /** knowledge bases attached to the chat (several are searched together) */
  knowledgeBases?: SessionKnowledgeBase[]
  /** ZIM books selected for the session (offline Wikipedia, MedlinePlus…) */
  zimBooks?: SessionZimBook[]
  /** an EPUB book attached to the chat: the model gets tools to look in it */
  book?: AttachedBook
  messages: Message[]
  /**
   * The whole conversation (not only what is in the context) and its compaction points: when part
   * of it was compacted, the model gets tools to search and read those messages.
   */
  history?: {
    messages: Message[]
    compactionPoints?: CompactionPoint[]
    /** What the model gets in its context; the rest of `messages` is what it can look up */
    contextMessages?: Message[]
    sessionId?: string
    /** The other chapters of the chat, none of which is in the context, and the number of the current one */
    chapters?: ChapterHistory[]
    currentChapter?: number
  }
  /** What of the user's conversations the model may search (the setting "Chat memory"), default this chat */
  chatMemory?: ChatMemoryScope
  /** The skills of the copilot the chat (or this message) is from: offered as a list, loaded on demand */
  skills?: Skill[]
  /** Lets the model search the user's notes: how to read them (see toolsets/notes.ts); unset: no such tools */
  notes?: () => Promise<Note[]> | Note[]
  /** ...and the files of the notes folder, when one is chosen (only with `notes`) */
  folderNotes?: FolderNotesAccess
  /**
   * The shared-notes protocol over the notes folder (toolsets/notes-protocol.ts): when set, its two tools and its
   * block replace the notes tools above, word for word as a notes adapter is trained with them; they search the
   * notes saved in the app (`notes`) too
   */
  notesProtocol?: (name: string, args: unknown) => Promise<string>
  /** The copilot the skills are from, named when the user is asked whether a script may run */
  skillsSource?: string
  /** The Core server's artifacts of this chat; unset: no such tools (Core is off, or nobody could see the result) */
  artifacts?: ArtifactsAccess
  /** Core: maps of long documents from the shared folders; unset when there are none to offer */
  docMaps?: DocMapAccess
  /** Core: the manual of the app as a search for the model */
  appHelp?: AppHelpAccess
  /** Core: scheduled tasks; unset for a message from Telegram, a task or the API, which may not make tasks */
  tasks?: TasksAccess
  /** Core: reactions to events (see shared/reactions.ts), on the same terms as tasks */
  reactions?: ReactionsAccess
  /** Core: pictures drawn by a picture model; unset without one, and for a message nobody is there to answer for */
  pictures?: PicturesAccess
  /** MQTT: publish and read (see toolsets/mqtt.ts); unset where not connected, nothing allowed, or for a reaction */
  mqtt?: MqttAccess
  /** Limits the chat to these tool servers (ids), of those that are on in the settings; unset: all of them */
  mcpServers?: string[]
  /** How a picture or sound in the result of an MCP tool reaches the model: as itself or as a note (see shared/tool-media.ts); default: a note */
  toolMedia?: 'media' | 'note'
  /**
   * Only tools their servers declare read-only (no Shell, no file changes). Used for messages that
   * come from Telegram, which nobody watches at the computer.
   */
  readOnlyTools?: boolean
  /** the descriptions come on request (see shared/tools-on-demand.ts); unset: all tools are declared */
  onDemand?: { read: Set<string>; argumentsAsText?: boolean }
  /** whom the agent's and the expert's work is counted to */
  meter?: Meter
}

export interface BuildToolsResult {
  tools: ToolSet
  /** the tools the model can use, declared or behind call_tool */
  toolNames: string[]
  instructions: string
  /** What a sub-agent gets: the same tools without the ones that need the conversation or an agent */
  agentTools: ToolSet
  agentInstructions: string
  /** The numbers of the passages found for this answer; unset without a knowledge base */
  sources?: SourceRegistry
}

function getSessionAttachmentRagIds(messages: Message[]): number[] {
  return Array.from(
    new Set(
      messages.flatMap((message) =>
        (message.files ?? [])
          .filter(
            (file) =>
              file.ragMode === 'session-retrieval' &&
              file.sessionAttachmentAvailability !== 'blocked' &&
              typeof file.sessionAttachmentId === 'number'
          )
          .map((file) => file.sessionAttachmentId as number)
      )
    )
  )
}

/**
 * Builds the tool set and instructions for a chat session based on model capabilities and session options.
 *
 * Returns tools only for features the model supports.
 * Returns instructions for the system prompt describing available toolsets.
 */
export async function buildToolsForSession(
  model: ModelInterface,
  options: BuildToolsOptions
): Promise<BuildToolsResult> {
  const {
    webBrowsing,
    offerWebSearch,
    knowledgeBases,
    zimBooks,
    book,
    messages,
    history,
    chatMemory = 'chat',
    mcpServers,
    toolMedia,
    skills,
    skillsSource,
    notes,
    folderNotes,
    notesProtocol,
    artifacts,
    appHelp,
    docMaps,
    tasks: tasksAccess,
    reactions: reactionsAccess,
    pictures: picturesAccess,
    mqtt: mqttAccess,
    readOnlyTools,
    onDemand,
    meter,
  } = options

  const hasInlineFileOrLink = messages.some(
    (m) => m.links?.length || m.files?.some((file) => file.ragMode !== 'session-retrieval')
  )
  const sessionAttachmentIds = getSessionAttachmentRagIds(messages)
  const needFileToolSet = hasInlineFileOrLink && model.isSupportToolUse('read-file')
  const needSessionAttachmentRagToolSet = sessionAttachmentIds.length > 0 && model.isSupportToolUse('read-file')
  const kbSupported = !!knowledgeBases?.length && model.isSupportToolUse('knowledge-base')
  const webSupported = webBrowsing && model.isSupportToolUse('web-browsing')
  const searchProvider = settingActions.getExtensionSettings().webSearch.provider
  const includeParseLinkTool = webSupported && canReadPages(searchProvider)

  let kbToolSet: Awaited<ReturnType<typeof getKBToolSet>> | null = null
  let sources: SourceRegistry | undefined
  if (knowledgeBases?.length && kbSupported) {
    try {
      // the answers as they are kept, and what of an earlier chapter came along
      sources = createSourceRegistry([...messages, ...(history?.messages ?? [])])
      kbToolSet = await getKBToolSet(knowledgeBases, sources)
    } catch (err) {
      console.error('Failed to load knowledge base toolset:', err)
    }
  }

  let sessionAttachmentRagToolSet: Awaited<ReturnType<typeof getSessionAttachmentRagToolSet>> | null = null
  if (needSessionAttachmentRagToolSet) {
    try {
      sessionAttachmentRagToolSet = await getSessionAttachmentRagToolSet(sessionAttachmentIds)
    } catch (err) {
      console.error('Failed to load session attachment RAG toolset:', err)
    }
  }

  const zimFiles = settingsStore.getState().zimLibrary?.files ?? []
  const zimToolSet =
    zimBooks?.length && zimFiles.length && model.isSupportToolUse('knowledge-base')
      ? getZimToolSet(zimFiles, zimBooks)
      : null

  const toolsOk = model.isSupportToolUse()
  const bookToolSet =
    toolsOk && book
      ? getBookToolSet(book, {
          // the reader's highlights, only when they let the model see them (the store is loaded when it is asked)
          ...(settingsStore.getState().highlightsForModel === true
            ? { highlights: async () => (await import('@/stores/uiStore')).uiStore.getState().bookMarks[book.path] }
            : {}),
        })
      : null
  const hiddenHistory =
    history && toolsOk
      ? history.contextMessages
        ? getHiddenHistory(history.messages, history.contextMessages)
        : getCompactedHistory(history.messages, history.compactionPoints)
      : null
  const otherChapters = toolsOk ? (history?.chapters ?? []) : []
  const chatHistoryToolSet = toolsOk
    ? getChatMemoryToolSet({
        hidden: hiddenHistory,
        scope: chatMemory,
        currentChatId: history?.sessionId,
        chapters: otherChapters,
        currentChapter: history?.currentChapter,
      })
    : null

  // scripts of skills: in the sandbox where the app has one; on the user's computer only here in the desktop app,
  // and never for a message from Telegram (nobody is at the computer to be asked)
  const scriptRunners: ScriptRunners = {
    ...(platform.runSkillScript
      ? { sandbox: (code: string, input: string) => platform.runSkillScript?.(code, input) ?? Promise.resolve({}) }
      : {}),
    ...(platform.runSystemScript && !readOnlyTools
      ? { system: (run: Parameters<SystemScriptRunner>[0]) => platform.runSystemScript?.(run) ?? Promise.resolve({}) }
      : {}),
  }
  const notesToolSet =
    toolsOk && notesProtocol
      ? getNotesProtocolToolSet(notesProtocol, notes)
      : toolsOk && notes
        ? getNotesToolSet(notes, folderNotes)
        : null
  const skillsToolSet = toolsOk && skills?.length ? getSkillsToolSet(skills, scriptRunners, skillsSource) : null

  const expertToolSet = getExpertToolSet(model, meter)

  let instructions = ''
  if (chatHistoryToolSet?.description) {
    instructions += chatHistoryToolSet.description
  }
  if (kbToolSet && kbSupported) {
    instructions += kbToolSet.description
  }
  if (zimToolSet) {
    instructions += zimToolSet.description
  }
  if (sessionAttachmentRagToolSet) {
    instructions += sessionAttachmentRagToolSet.description
  }
  if (bookToolSet) {
    instructions += bookToolSet.description
  }
  if (needFileToolSet) {
    instructions += fileToolSet.description
  }
  if (webSupported) {
    instructions += getToolSetDescription({ includeParseLink: includeParseLinkTool })
  }
  if (skillsToolSet) {
    instructions += skillsToolSet.description
  }
  if (notesToolSet) {
    instructions += notesToolSet.description
  }
  if (expertToolSet) {
    instructions += expertToolSet.description
  }

  let tools: ToolSet = {
    ...mcpController.getAvailableTools(mcpServers, { media: toolMedia }),
  }
  if (readOnlyTools) {
    const allowed = mcpController.getReadOnlyToolNames(mcpServers)
    tools = Object.fromEntries(Object.entries(tools).filter(([name]) => allowed.has(name)))
  }

  if (webBrowsing && webSupported) {
    tools.web_search = webSearchTool
    // Inject parse_link based on the selected provider's declared capability.
    // Validation (Pro for build-in, API key for third parties) happens at execution time.
    if (includeParseLinkTool) {
      tools.parse_link = parseLinkTool
    }
  }

  if (offerWebSearch && !webBrowsing && toolsOk) {
    tools = { ...tools, ...getWebOfferToolSet() }
  }

  if (chatHistoryToolSet) {
    tools = { ...tools, ...chatHistoryToolSet.tools }
  }

  if (skillsToolSet) {
    tools = { ...tools, ...skillsToolSet.tools }
  }

  if (notesToolSet) {
    tools = { ...tools, ...notesToolSet.tools }
  }

  if (expertToolSet) {
    tools = { ...tools, ...expertToolSet.tools }
  }

  if (kbToolSet && kbSupported) {
    tools = { ...tools, ...kbToolSet.tools }
  }

  if (zimToolSet) {
    tools = { ...tools, ...zimToolSet.tools }
  }

  if (sessionAttachmentRagToolSet) {
    tools = { ...tools, ...sessionAttachmentRagToolSet.tools }
  }

  if (bookToolSet) {
    tools = { ...tools, ...bookToolSet.tools }
  }

  if (needFileToolSet) {
    tools = { ...tools, ...fileToolSet.tools }
  }

  // Core: documents shown in a panel next to the chat
  const artifactsToolSet = toolsOk && artifacts ? getArtifactsToolSet(artifacts) : null
  if (artifactsToolSet) {
    instructions += artifactsToolSet.description
    tools = { ...tools, ...artifactsToolSet.tools }
  }

  const helpToolSet = toolsOk && appHelp ? getAppHelpToolSet(appHelp) : null
  if (helpToolSet) {
    instructions += helpToolSet.description
    tools = { ...tools, ...helpToolSet.tools }
  }
  const docMapToolSet = toolsOk && docMaps ? getDocMapToolSet(docMaps) : null
  if (docMapToolSet) {
    instructions += docMapToolSet.description
    tools = { ...tools, ...docMapToolSet.tools }
  }
  const tasksToolSet = toolsOk && tasksAccess ? getTasksToolSet(tasksAccess) : null
  if (tasksToolSet) {
    instructions += tasksToolSet.description
    tools = { ...tools, ...tasksToolSet.tools }
  }
  const reactionsToolSet = toolsOk && reactionsAccess ? getReactionsToolSet(reactionsAccess) : null
  if (reactionsToolSet) {
    instructions += reactionsToolSet.description
    tools = { ...tools, ...reactionsToolSet.tools }
  }
  const picturesToolSet = toolsOk && picturesAccess ? getPicturesToolSet(picturesAccess) : null
  if (picturesToolSet) {
    instructions += picturesToolSet.description
    tools = { ...tools, ...picturesToolSet.tools }
  }
  const mqttToolSet = toolsOk && mqttAccess ? getMqttToolSet(mqttAccess) : null
  if (mqttToolSet) {
    instructions += mqttToolSet.description
    tools = { ...tools, ...mqttToolSet.tools }
  }

  // A code tool for exact calculations, unless the Files server's run_script is already here
  // (on request it is always declared: what is declared must not change with the Files server)
  if (model.isSupportToolUse() && (onDemand || !Object.keys(tools).some((name) => name.endsWith('run_script')))) {
    const calculateToolSet = getCalculateToolSet()
    if (calculateToolSet) {
      instructions += calculateToolSet.description
      tools = { ...tools, ...calculateToolSet.tools }
    }
  }

  // Very large results reach the model cut; read_tool_result reads any saved result in full.
  // Only when some tool can bring one (arithmetic alone does not), or the chat has one from a tool that is off now.
  const saved = history?.messages ?? messages
  if (model.isSupportToolUse() && (onDemand || hasLongResultTools(Object.keys(tools)) || hasLongToolResults(saved))) {
    const reading = addToolResultReading(tools, saved)
    tools = reading.tools
    instructions += reading.description
  }

  // The agent works with the same tools but without the conversation (so no chat history tools)
  const agentTools: ToolSet = { ...tools }
  for (const name of Object.keys(chatHistoryToolSet?.tools ?? {})) delete agentTools[name]
  // an agent that reads a long document can read and write its map too: that is what a delegated read is for
  for (const name of [
    ...ARTIFACT_TOOLS,
    ...TASK_TOOLS,
    ...REACTION_TOOLS,
    ...MQTT_TOOLS,
    APP_HELP_TOOL,
    DRAW_PICTURE_TOOL,
    NEED_WEB_SEARCH_TOOL,
  ])
    delete agentTools[name]
  let agentInstructions = chatHistoryToolSet ? instructions.replace(chatHistoryToolSet.description, '') : instructions
  for (const set of [artifactsToolSet, helpToolSet, tasksToolSet, reactionsToolSet, picturesToolSet, mqttToolSet]) {
    if (set) agentInstructions = agentInstructions.replace(set.description, '')
  }
  const agentToolSet = getAgentToolSet(model, agentTools, agentInstructions, meter)
  if (agentToolSet) {
    instructions += agentToolSet.description
    tools = { ...tools, ...agentToolSet.tools }
  }

  const toolNames = Object.keys(tools)
  if (onDemand && toolsOk) {
    const put = await putOnDemand(tools, onDemand)
    tools = put.tools
    instructions += put.list
  }

  return { tools, toolNames, instructions, agentTools, agentInstructions, ...(kbToolSet ? { sources } : {}) }
}
