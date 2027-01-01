import { groupsRead, unmediated, usesToolsOnDemand } from '@shared/tools-on-demand'
import { switchedOff, toolServers } from '@shared/tool-servers'
import { currentChapterNumber, getHiddenHistory, memoryParts, otherChapters, searchParts } from '@shared/chat-history'
import { buildContext } from '@shared/context'
import { estimateRequestOverhead, rememberOverhead, requestSetupKey } from '@shared/context/request-overhead'
import { estimateToolCallTokens, roughTokens, toolHistoryFor } from '@shared/context/tool-history'
import { ChatboxAIAPIError, OCRError } from '@shared/models/errors'
import { isToolsUnsupportedError } from '@shared/models/tool-support-error'
import type { ChatStreamOptions, ModelStreamPart } from '@shared/models/types'
import { allowedHits, formatRecall, recallAccess, recallMark } from '@shared/recall'
import { summarizeRequest } from '@shared/request-summary'
import { SECOND_PASS_TOOL } from '@shared/second-pass'
import { mergeSkills } from '@shared/skills'
import { TOOL_RESULT_UI_KEY } from '@shared/tool-result-ui'
import {
  type Message,
  type MessageContentParts,
  type MessageToolCallPart,
  ModelProviderEnum,
  ModelProviderType,
  type Settings,
} from '@shared/types'
import { cancelUnfinishedToolCalls, getMessageText, sequenceMessages } from '@shared/utils/message'
import type { ToolSet } from 'ai'
import { t } from 'i18next'
import { createModel, createModelDependencies } from '@/adapters'
import { getNotes } from '@/hooks/useNotes'
import { getLogger } from '@/lib/utils'
import { contentsFor, helpForModel } from '@/manual/help'
import * as appleAppStore from '@/packages/apple_app_store'
import { artifactsAccessFor, coreEnabled } from '@/packages/artifacts/access'
import { chapterCarryOver, withCarryOver } from '@/packages/context-management/chapter-carry-over'
import { getModelContextWindowFromSettings } from '@/packages/context-management/compaction'
import { DEFAULT_KEEP_EXCHANGES, keepBudgetTokens } from '@/packages/context-management/compaction-split'
import { estimateExchangeTokens } from '@/packages/context-management/exchange-tokens'
import { copilotAnswerNote, resourcesForCall, settingsForCall } from '@/packages/copilot-call'
import { docMapAccessFor } from '@/packages/core/doc-map-access'
import { mqttAccess, mqttToolsAvailable } from '@/packages/core/mqtt-access'
import { reactionsAccess } from '@/packages/core/reactions-access'
import { picturesAccessFor } from '@/packages/core/pictures-access'
import { tasksAccess } from '@/packages/core/tasks-access'
import { captureRequest } from '@/packages/local-api/debug-capture'
import { describeToolsForDebug } from '@/packages/local-api/describe-tools'
import { ANSWER_NUDGE, endedWithoutAnswer } from '@/packages/model-calls/answer-nudge'
import { convertToModelMessages, findRevertedToolCalls } from '@/packages/model-calls/message-utils'
import { buildFollowUp, runSecondPass, splitDraft } from '@/packages/model-calls/second-pass'
import { buildTailBlock, injectTailContext } from '@/packages/model-calls/tail-context'
import { hasDataTools } from '@/packages/model-calls/tool-kinds'
import type { AgentResult } from '@/packages/model-calls/toolsets/agent'
import { composeVisualHints } from '@/packages/model-calls/visual-hints'
import { applyUserPrompt, composeWorkingRules } from '@/packages/model-calls/working-rules'
import { folderNotesAccess, notesProtocolFor } from '@/packages/notes-folder'
import { appRecallDeps, findRecall } from '@/packages/recall'
import { resolver } from '@/packages/model-calls/toolsets/on-demand'
import { isOwnComputer } from '@/packages/spending/billing'
import { AnswerMeter } from '@/packages/spending'
import { keepRequest } from '@/packages/request-snapshots'
import { estimateTokensFromMessages } from '@/packages/token'
import platform from '@/platform'
import storage from '@/storage'
import { StorageKeyGenerator } from '@/storage/StoreStorage'
import { featureFlags } from '@/utils/feature-flags'
import { SESSION_ATTACHMENT_RAG_LOG_PREFIX } from '../../../shared/session-attachment-rag/logging'
import * as chatStore from '../chatStore'
import { notifyReplyDone } from '../replyEvents'
import { settingsStore } from '../settingsStore'
import { uiStore } from '../uiStore'
import { createAttachmentResolver } from './attachment-resolver'
import { applyLegacyToolFallback } from './legacy-tool-fallback'
import { persistStreamingMessage, updateStreamingCache } from './messages'
import { getOCRModel, ocrImagesInMessages } from './ocr-helper'
import { createInitialState, processStreamChunk } from './stream-chunk-processor'
import { getMaxToolSteps, getStepLimitInfoPart } from './tool-steps'
import { disableModelToolUse } from './tool-support'
import { buildToolsForSession } from './tools-builder'
import {
  findTargetMessageIndex,
  getSessionWebBrowsing,
  handleGenerationError,
  initializeTargetMessage,
  trackGenerateEvent,
} from './utils'

const log = getLogger('session-orchestration')

async function refreshSessionAttachmentStatuses(messages: Message[]): Promise<Message[]> {
  if (platform.type !== 'desktop') {
    return messages
  }

  const ids = Array.from(
    new Set(
      messages.flatMap((message) =>
        (message.files ?? [])
          .filter((file) => file.sessionAttachmentId)
          .map((file) => file.sessionAttachmentId as number)
      )
    )
  )

  if (ids.length === 0) {
    return messages
  }

  const controller = platform.getSessionAttachmentRagController()
  const attachments = await controller.getAttachments(ids)
  log.debug(
    `${SESSION_ATTACHMENT_RAG_LOG_PREFIX} Refreshed attachment statuses: count=${attachments.length}, statuses=${attachments
      .map((attachment) => `${attachment.id}:${attachment.indexStatus ?? attachment.status}`)
      .join(',')}`
  )
  const availabilityMap = new Map(attachments.map((attachment) => [attachment.id, attachment.availability]))
  const indexStatusMap = new Map(attachments.map((attachment) => [attachment.id, attachment.indexStatus]))
  const chunkCountMap = new Map(attachments.map((attachment) => [attachment.id, attachment.chunkCount]))
  const totalChunksMap = new Map(attachments.map((attachment) => [attachment.id, attachment.totalChunks]))
  const embeddedChunksMap = new Map(attachments.map((attachment) => [attachment.id, attachment.embeddedChunks]))
  const indexingStageMap = new Map(attachments.map((attachment) => [attachment.id, attachment.indexingStage]))

  return messages.map((message) => {
    if (!message.files?.length) {
      return message
    }

    const files = message.files.map((file) => {
      if (!file.sessionAttachmentId) {
        return file
      }
      return {
        ...file,
        sessionAttachmentAvailability:
          availabilityMap.get(file.sessionAttachmentId) ?? file.sessionAttachmentAvailability,
        sessionAttachmentIndexStatus: indexStatusMap.get(file.sessionAttachmentId) ?? file.sessionAttachmentIndexStatus,
        sessionAttachmentStatus: indexStatusMap.get(file.sessionAttachmentId) ?? file.sessionAttachmentStatus,
        sessionAttachmentChunkCount: chunkCountMap.get(file.sessionAttachmentId) ?? file.sessionAttachmentChunkCount,
        sessionAttachmentTotalChunks: totalChunksMap.get(file.sessionAttachmentId) ?? file.sessionAttachmentTotalChunks,
        sessionAttachmentEmbeddedChunks:
          embeddedChunksMap.get(file.sessionAttachmentId) ?? file.sessionAttachmentEmbeddedChunks,
        sessionAttachmentIndexingStage:
          indexingStageMap.get(file.sessionAttachmentId) ?? file.sessionAttachmentIndexingStage,
      }
    })

    return { ...message, files }
  })
}

/** A call through call_tool as a call of the tool itself */
function asMeant(chunk: ModelStreamPart<ToolSet>, resolve: (name: string) => string | undefined) {
  if (chunk.type !== 'tool-call') return chunk
  const { args, ...meant } = unmediated(chunk.toolName, chunk.input, resolve)
  return { ...chunk, ...meant, input: args } as ModelStreamPart<ToolSet>
}

const isGemini = (provider: string | undefined, settings: Settings) =>
  provider === ModelProviderEnum.Gemini ||
  settings.customProviders?.some((p) => p.id === provider && p.type === ModelProviderType.Gemini) === true

export async function orchestrateGeneration(
  sessionId: string,
  targetMsg: Message,
  options?: { operationType?: 'send_message' | 'regenerate'; toolsUnsupportedRetry?: boolean }
) {
  const session = await chatStore.getSession(sessionId)
  const sessionSettings = await chatStore.getSessionSettings(sessionId)
  const globalSettings = settingsStore.getState().getSettings()
  const configs = await platform.getConfig()

  if (!session || !sessionSettings) {
    return
  }

  // A copilot called with `/` for the message this answer is for: its model and settings count for this answer only
  const earlier = findTargetMessageIndex(session, targetMsg.id)
  const answered = earlier
    ? earlier.messages
        .slice(0, earlier.index)
        .reverse()
        .find((m) => m.role === 'user')
    : undefined
  const copilotCall = answered?.copilotCall
  const settings = settingsForCall(sessionSettings, copilotCall)

  trackGenerateEvent(sessionId, settings, globalSettings, session.type, options)

  const startTime = Date.now()
  let firstTokenLatency: number | undefined
  const persistInterval = 2000
  let lastPersistTimestamp = Date.now()

  const originalTargetMsg = targetMsg
  targetMsg = await initializeTargetMessage(targetMsg, settings, globalSettings, session.type)

  await persistStreamingMessage(sessionId, targetMsg)

  const found = findTargetMessageIndex(session, targetMsg.id)
  if (!found) return
  const { messages, index: targetMsgIx } = found

  const controller = new AbortController()
  let toolsSent = false
  // the message this answer is for (set once the history is known); the Telegram bridge reads it when the answer ends
  let answeredUserMessage: Message | undefined
  // counts the steps of this answer and of all that works for it
  const meter = new AnswerMeter(sessionId, settings, session, answered?.scheduled ? 'task' : 'answer')

  try {
    const dependencies = await createModelDependencies()
    const model = await createModel(settings, dependencies, meter)
    const { knowledgeBases, zimBooks, webBrowsing } = resourcesForCall(copilotCall, {
      knowledgeBases: uiStore.getState().sessionKnowledgeBaseMap[sessionId],
      zimBooks: uiStore.getState().sessionZimMap[sessionId],
      webBrowsing: getSessionWebBrowsing(sessionId, settings.provider),
    })

    const attachmentResolver = createAttachmentResolver()
    // what of the tool calls of earlier turns the model gets
    const toolHistory = toolHistoryFor({
      toolResultsInHistory: globalSettings.toolResultsInHistory,
      provider: settings.provider,
      modelUsesTools: model.isSupportToolUse(),
    })
    // a new chapter does not start the model from nothing: the last exchanges of the chapter before it come along
    const carriedOver = chapterCarryOver(
      session,
      messages,
      globalSettings.compactionKeepExchanges ?? DEFAULT_KEEP_EXCHANGES,
      keepBudgetTokens(getModelContextWindowFromSettings(settings.provider, settings.modelId, globalSettings)),
      (list) => estimateExchangeTokens(list, toolHistory)
    )
    const messagesForPrompt = await refreshSessionAttachmentStatuses(
      withCarryOver(messages.slice(0, targetMsgIx), carriedOver)
    )
    answeredUserMessage = [...messagesForPrompt].reverse().find((m) => m.role === 'user')
    // a reaction to an event that is not trusted: the event may come from anyone who can write to its topic, so the
    // answer runs without the notes and the other chats (see shared/reactions.ts)
    const untrustedEvent =
      !!answeredUserMessage?.scheduled?.event && answeredUserMessage.scheduled.event.trusted !== true
    let promptMsgs = await buildContext(messagesForPrompt, {
      attachmentResolver,
      compactionPoints: session.compactionPoints,
      modelSupportToolUseForFile: model.isSupportToolUse('read-file'),
      keepToolCallRounds: toolHistory.keepToolCallRounds,
      oldToolCalls: toolHistory.oldToolCalls,
      maxContextMessageCount: settings.maxContextMessageCount,
    })

    // as it was built: a search for a model without tools rewrites the newest message below
    const contextSent = promptMsgs

    const infoParts: MessageContentParts = []

    if (options?.toolsUnsupportedRetry) {
      infoParts.push({
        type: 'info',
        text: t(
          'Model {{modelName}} does not support tool use, so it has been turned off for this model. You can turn it back on in the model settings.',
          { modelName: model.modelId }
        ),
      })
    }

    if (
      !model.isSupportVision() &&
      promptMsgs.some((m) => m.contentParts.some((c) => c.type === 'image' && !c.ocrResult))
    ) {
      const ocrResult = getOCRModel(globalSettings, configs, dependencies, sessionId)
      if (!ocrResult) {
        throw ChatboxAIAPIError.fromCodeName('model_not_support_image_2', 'model_not_support_image_2')
      }
      try {
        await ocrImagesInMessages(promptMsgs, ocrResult.model)
      } catch (err) {
        throw new OCRError(ocrResult.providerName, err instanceof Error ? err : new Error(`${err}`))
      }
      infoParts.push({
        type: 'info',
        text: t('Current model {{modelName}} does not support image input, using OCR to process images', {
          modelName: model.modelId,
        }),
      })
    }

    const { promptMsgs: updatedMsgs, fallbackToolCallPart } = await applyLegacyToolFallback({
      model,
      promptMsgs,
      knowledgeBases,
      webBrowsing,
      signal: controller.signal,
    })
    promptMsgs = updatedMsgs

    // a picture in a tool's result goes as a picture only where the provider takes it and the model sees it
    const toolMedia: 'media' | 'note' = model.isSupportVision() && model.isSupportToolResultMedia?.() ? 'media' : 'note'
    const toolsOnDemand =
      model.isSupportToolUse() &&
      usesToolsOnDemand({
        chat: settings.toolsOnDemand,
        app: globalSettings.mcp?.toolsOnDemand,
        provider: settings.provider,
        ownComputer: isOwnComputer(settings.provider ?? ''),
        messages: messages.slice(0, targetMsgIx),
      })
    const callForm = toolsOnDemand && isGemini(settings.provider, globalSettings) ? 'text' : toolsOnDemand
    const { tools, toolNames, instructions, agentTools, agentInstructions, sources } = await buildToolsForSession(
      model,
      {
        webBrowsing,
        // under the answer to a message typed in the window (see shared/web-offer.ts)
        offerWebSearch:
          !answeredUserMessage?.telegram &&
          !answeredUserMessage?.scheduled &&
          !answeredUserMessage?.api &&
          copilotCall?.profile?.webBrowsing === undefined,
        knowledgeBases,
        zimBooks,
        book: session.book,
        messages: promptMsgs,
        history: {
          // the numbers the model sees (#1, #2…) are those of the chapter: the carried exchanges are not part of it
          messages: messages.slice(0, targetMsgIx),
          compactionPoints: session.compactionPoints,
          contextMessages: promptMsgs,
          sessionId: session.id,
          // the other chapters of this chat are outside the context, and can be searched
          chapters: otherChapters(session, promptMsgs),
          currentChapter: (session.threads?.length ?? 0) > 0 ? currentChapterNumber(session) : undefined,
        },
        // a copilot's profile may set both for its chats
        chatMemory: untrustedEvent ? 'chat' : (settings.chatMemory ?? globalSettings.chatMemory ?? 'chat'),
        mcpServers: settings.mcpServers,
        toolMedia,
        // the copilot's skills: the chat's own, and those of a copilot called for this message
        skills: mergeSkills(session.skills, copilotCall?.skills),
        // the user's notes, when they allowed the model to search them
        notes: globalSettings.notesForModel === true && !untrustedEvent ? getNotes : undefined,
        // ...and the files of the notes folder, when one is chosen; it may change them only for a message someone watches
        folderNotes:
          globalSettings.notesForModel === true && !untrustedEvent
            ? folderNotesAccess(
                !answeredUserMessage?.telegram && !answeredUserMessage?.scheduled && !answeredUserMessage?.api
              )
            : undefined,
        // ...or, when asked for, the shared-notes protocol over the notes folder (for a model trained on it)
        notesProtocol: untrustedEvent ? undefined : notesProtocolFor(globalSettings),
        // Core: artifacts, shown in a panel (nobody sees one in Telegram)
        artifacts:
          coreEnabled(globalSettings.mcp?.enabledBuiltinServers, settings.mcpServers) && !answeredUserMessage?.telegram
            ? artifactsAccessFor(session.id)
            : undefined,
        // Core: the manual of the app, for any message
        appHelp: coreEnabled(globalSettings.mcp?.enabledBuiltinServers, settings.mcpServers)
          ? { search: (query) => helpForModel(query), contents: contentsFor }
          : undefined,
        // Core: maps of long documents (files of the shared folders, written only where the user allowed changes; and the
        // attachments of this chat, kept in the chat), none written for a message that nobody watches
        docMaps: untrustedEvent
          ? undefined
          : docMapAccessFor({
              enabledBuiltinServers: globalSettings.mcp?.enabledBuiltinServers,
              chatServers: settings.mcpServers,
              folders: globalSettings.mcp?.fileAccess?.folders,
              allowWrite: globalSettings.mcp?.fileAccess?.allowWrite,
              restricted: !!(
                answeredUserMessage?.telegram ||
                answeredUserMessage?.scheduled ||
                answeredUserMessage?.api
              ),
              desktop: platform.type === 'desktop',
              sessionId: session.id,
              messages,
            }),
        // Core: tasks that the model makes need the user's yes, and not from a message that no one is there to watch
        tasks:
          coreEnabled(globalSettings.mcp?.enabledBuiltinServers, settings.mcpServers) &&
          !answeredUserMessage?.telegram &&
          !answeredUserMessage?.scheduled &&
          !answeredUserMessage?.api
            ? tasksAccess()
            : undefined,
        // Core: reactions to events, on the same terms (and only on the desktop, where the main process runs them)
        reactions:
          coreEnabled(globalSettings.mcp?.enabledBuiltinServers, settings.mcpServers) &&
          platform.type === 'desktop' &&
          !answeredUserMessage?.telegram &&
          !answeredUserMessage?.scheduled &&
          !answeredUserMessage?.api
            ? reactionsAccess()
            : undefined,
        // Core: pictures by the user's picture model, for their yes (each costs money): only where they are there to give it
        pictures:
          coreEnabled(globalSettings.mcp?.enabledBuiltinServers, settings.mcpServers) &&
          !answeredUserMessage?.telegram &&
          !answeredUserMessage?.scheduled &&
          !answeredUserMessage?.api
            ? picturesAccessFor(session.id, [
                ...(session.threads ?? []).flatMap((thread) => thread.messages),
                ...messages.slice(0, targetMsgIx),
              ])
            : undefined,
        // MQTT: while connected and some topic is allowed; never for a reaction (its scripts publish); from Telegram, a
        // task or the API without the topics that need the user's yes (nobody is there to give it)
        mqtt:
          platform.type === 'desktop' && mqttToolsAvailable() && !answeredUserMessage?.scheduled?.event
            ? mqttAccess(
                answeredUserMessage?.telegram
                  ? 'telegram'
                  : answeredUserMessage?.scheduled
                    ? 'task'
                    : answeredUserMessage?.api
                      ? 'api'
                      : 'chat',
                session.id
              )
            : undefined,
        skillsSource: copilotCall?.name ?? (session.copilotId ? session.name : undefined),
        readOnlyTools:
          answeredUserMessage?.telegram?.restricted === true ||
          answeredUserMessage?.scheduled?.restricted === true ||
          answeredUserMessage?.api?.restricted === true,
        onDemand: toolsOnDemand ? { read: groupsRead(promptMsgs), argumentsAsText: callForm === 'text' } : undefined,
        meter,
      }
    )

    // Everything that changes between requests goes into the tail (see tail-context.ts),
    // so the system prompt and history stay byte-identical and the prompt cache holds.
    const { toolResults } = toolHistory
    const servers = toolServers(toolNames)
    const workingRules = globalSettings.workingRules !== false ? composeWorkingRules(toolNames) : ''
    // not for a Telegram reply: tables render there, diagrams and pictures from the app's own scheme do not
    const visualHints =
      globalSettings.visualHints !== false && !answeredUserMessage?.telegram && !answeredUserMessage?.scheduled?.prompt
        ? composeVisualHints({ toolNames, webPictures: globalSettings.webPicturesInAnswers !== false })
        : ''
    // A message that points back ("do you remember we discussed…") gets what the model cannot see: the part of this chat
    // outside its context and, where allowed, the other chats and notes. The finds are kept on the message, so
    // regenerating gives the same result; the text is built from what the settings allow now (see shared/recall.ts).
    const chatMemoryNow = settings.chatMemory ?? globalSettings.chatMemory ?? 'chat'
    const access = recallAccess(chatMemoryNow, globalSettings.notesForModel === true)
    if (answeredUserMessage && !answeredUserMessage.recall && !answeredUserMessage.scheduled) {
      // the part of this chat outside the context is worked out only when the message points back
      const found = await findRecall(
        getMessageText(answeredUserMessage),
        { access, currentChatId: sessionId },
        appRecallDeps((query, limit) =>
          searchParts(
            memoryParts(
              getHiddenHistory(messages.slice(0, targetMsgIx), promptMsgs),
              otherChapters(session, promptMsgs),
              (session.threads?.length ?? 0) > 0 ? currentChapterNumber(session) : undefined
            ),
            query,
            limit
          )
        )
      )
      if (found) {
        answeredUserMessage = { ...answeredUserMessage, recall: found }
        const keep = answeredUserMessage
        void chatStore
          .updateMessage(sessionId, keep.id, { recall: found })
          .catch((err) => console.warn('could not keep what was found for a message', err))
      }
    }
    const recallText = answeredUserMessage?.recall ? formatRecall(answeredUserMessage.recall.hits, access) : undefined
    // the part of the tail that every request of this chat has, and the part that is for this message only
    const standingTail = {
      instructions: [workingRules, visualHints, instructions.trim()].filter(Boolean).join('\n\n'),
      includeMetadata: globalSettings.injectDefaultMetadata !== false,
      ephemeralToolResults: toolResults === 'current-turn' && hasDataTools(toolNames),
    }
    const tailBlock = buildTailBlock({
      ...standingTail,
      switchedOff: switchedOff(messagesForPrompt, servers),
      answerNotes: [
        answeredUserMessage?.telegram?.prompt,
        answeredUserMessage?.scheduled?.prompt,
        copilotCall ? copilotAnswerNote(copilotCall) : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      recall: recallText,
    })
    let injectedMessages = injectTailContext(applyUserPrompt(promptMsgs), tailBlock)

    if (!model.isSupportSystemMessage()) {
      injectedMessages = injectedMessages.map((m) => ({ ...m, role: m.role === 'system' ? 'user' : m.role }))
    }

    injectedMessages = sequenceMessages(injectedMessages)

    const coreMessages = await convertToModelMessages(injectedMessages, {
      revertedToolCalls: await findRevertedToolCalls(injectedMessages),
      modelSupportVision: model.isSupportVision(),
      toolMedia,
      preserveReasoning: settings.provider === ModelProviderEnum.DeepSeek,
      toolResults,
      toolsOnDemand: callForm,
    })

    // what really goes to the model, for the debug endpoint of the local API (nothing is built unless it is on)
    captureRequest(() => ({
      at: Date.now(),
      chatId: sessionId,
      provider: settings.provider,
      model: settings.modelId,
      messages: coreMessages,
      tools: describeToolsForDebug(tools),
      tail: tailBlock,
    }))

    const standingText = buildTailBlock(standingTail)
    const requestOverhead = estimateRequestOverhead(standingText, describeToolsForDebug(tools))
    // Telegram, a task and the API get fewer tools than the next message typed here, so their size is not remembered
    const typedHere =
      !answeredUserMessage?.telegram && !answeredUserMessage?.scheduled && !answeredUserMessage?.api && !copilotCall
    const requestSetup = typedHere
      ? requestSetupKey({
          modelUsesTools: model.isSupportToolUse(),
          webBrowsing,
          knowledgeBases: knowledgeBases?.length ?? 0,
          zimBooks: zimBooks?.length ?? 0,
          settings: globalSettings,
          chatServers: settings.mcpServers,
        })
      : undefined
    if (requestSetup) {
      uiStore.setState((state) => ({
        overheadBySetup: rememberOverhead(state.overheadBySetup, requestSetup, requestOverhead),
      }))
    }
    // the text of the attachments is in the messages by now, so it is not counted a second time from the files
    const textTokens = (list: Message[]) =>
      estimateTokensFromMessages(list.map((m) => ({ ...m, files: undefined, links: undefined })))
    const conversationTokens = textTokens(contextSent)
    // what this request holds besides the conversation, the part for this message only included
    const tokensAround =
      requestOverhead +
      roughTokens(tailBlock) -
      roughTokens(standingText) +
      Math.max(0, textTokens(promptMsgs) - conversationTokens)
    targetMsg = {
      ...targetMsg,
      cancel: () => controller.abort(),
      // the counter and the automatic compaction read it from the newest answer
      requestOverhead,
      requestSetup,
      seen: summarizeRequest({
        chapter: messages.slice(0, targetMsgIx),
        context: contextSent,
        toolHistory,
        readsFiles: model.isSupportToolUse('read-file'),
        recall: answeredUserMessage?.recall ? recallMark(allowedHits(answeredUserMessage.recall.hits, access)) : [],
        toolCount: toolNames.length,
        servers,
        onDemand: toolsOnDemand,
        webSearch: webBrowsing,
        tokens: {
          text: conversationTokens,
          standing: requestOverhead,
          once: tokensAround - requestOverhead,
          tail: roughTokens(tailBlock),
        },
      }),
    }
    keepRequest(targetMsg.id, {
      messages: coreMessages as { role: string; content: unknown }[],
      tools: describeToolsForDebug(tools),
    })
    updateStreamingCache(sessionId, targetMsg)

    const maxSteps = getMaxToolSteps()
    const chatOptions: ChatStreamOptions = {
      sessionId: session.id,
      signal: controller.signal,
      providerOptions: settings.providerOptions,
      thinkingLevel: settings.thinkingLevel,
      maxSteps,
    }

    if (Object.keys(tools).length > 0) {
      chatOptions.tools = tools as ToolSet
      toolsSent = true
    }

    const stream = model.chatStream(coreMessages, chatOptions) as AsyncGenerator<ModelStreamPart<ToolSet>>

    let processorState = createInitialState(fallbackToolCallPart ? [fallbackToolCallPart] : undefined)

    const streamCallbacks = {
      onFileReceived: async (mediaType: string, base64: string) => {
        const storageKey = StorageKeyGenerator.picture(`${session.id}:${targetMsg.id}`)
        await storage.setBlob(storageKey, `data:${mediaType};base64,${base64}`)
        return storageKey
      },
    }

    const resolveTool = resolver(toolNames)
    const consume = async (parts: AsyncGenerator<ModelStreamPart<ToolSet>>) => {
      for await (const sent of parts) {
        // the chat keeps the tool that was meant, not the one that called it
        const chunk = toolsOnDemand ? asMeant(sent, resolveTool) : sent
        const result = await processStreamChunk(chunk, processorState, streamCallbacks)
        processorState = result.state

        if (result.skipUpdate) {
          if (result.statusChunk && result.statusChunk.type === 'status') {
            targetMsg = {
              ...targetMsg,
              status: result.statusChunk.status ? [result.statusChunk.status] : [],
            }
            updateStreamingCache(sessionId, targetMsg)
          }
          continue
        }

        const nextMsg: Message = {
          ...targetMsg,
          contentParts: [...infoParts, ...processorState.contentParts],
        }

        const textLength = getMessageText(nextMsg, true, true).length
        if (!firstTokenLatency && textLength > 0) {
          firstTokenLatency = Date.now() - startTime
        }

        targetMsg = {
          ...nextMsg,
          status: textLength > 0 ? [] : nextMsg.status,
          firstTokenLatency,
        }

        const shouldPersist = Date.now() - lastPersistTimestamp >= persistInterval
        if (shouldPersist) {
          void persistStreamingMessage(sessionId, targetMsg)
        } else {
          updateStreamingCache(sessionId, targetMsg)
        }
        if (shouldPersist) {
          lastPersistTimestamp = Date.now()
        }
      }
    }

    await consume(stream)

    // A reply that ended with reasoning only (small models): continue once, asking for the answer
    if (!controller.signal.aborted && endedWithoutAnswer(processorState.contentParts, processorState.finishReason)) {
      const partial: Message = { id: targetMsg.id, role: 'assistant', contentParts: processorState.contentParts }
      const nudge: Message = {
        id: `${targetMsg.id}-nudge`,
        role: 'user',
        contentParts: [{ type: 'text', text: ANSWER_NUDGE }],
      }
      const continuation = await convertToModelMessages([partial, nudge], {
        modelSupportVision: model.isSupportVision(),
        toolMedia,
        preserveReasoning: settings.provider === ModelProviderEnum.DeepSeek,
        toolsOnDemand: callForm,
      })
      processorState = {
        ...processorState,
        currentTextPart: undefined,
        currentReasoningPart: undefined,
        finishReason: undefined,
      }
      await consume(
        model.chatStream([...coreMessages, ...continuation], chatOptions) as AsyncGenerator<ModelStreamPart<ToolSet>>
      )
    }

    // Rebox: second pass, switched on by the user for this message (see shared/second-pass.ts). A fresh
    // run of this model checks the draft against sources; then the model writes the final answer from
    // its report. The draft moves into the check's card; if the check fails, the draft stays.
    const askedForSecondPass = answeredUserMessage?.secondPass === true
    const draft = splitDraft(processorState.contentParts)
    if (askedForSecondPass && !controller.signal.aborted && draft.text) {
      const callId = `second-pass-${targetMsg.id}`
      const passPart = (state: MessageToolCallPart['state'], result: unknown): MessageToolCallPart => ({
        type: 'tool-call',
        state,
        toolCallId: callId,
        toolName: SECOND_PASS_TOOL,
        args: {},
        result,
      })
      const show = (parts: MessageContentParts) => {
        targetMsg = { ...targetMsg, contentParts: [...infoParts, ...parts] }
        updateStreamingCache(sessionId, targetMsg)
      }
      const draftParts = processorState.contentParts
      let last: AgentResult | undefined
      try {
        for await (const r of runSecondPass(
          model,
          agentTools,
          agentInstructions,
          messagesForPrompt,
          draft.text,
          controller.signal,
          meter
        )) {
          last = r
          show([...draftParts, passPart('call', r)])
        }
      } catch (err) {
        if (controller.signal.aborted) throw err
        last = {
          error: `The check failed: ${err instanceof Error ? err.message : String(err)}`,
        } as AgentResult
      }
      if (last && !last.error && last.report) {
        const ui = last[TOOL_RESULT_UI_KEY]
        const checked = passPart('result', { ...last, [TOOL_RESULT_UI_KEY]: { ...ui, draft: draft.text } })
        processorState = {
          ...processorState,
          contentParts: [...draftParts.filter((_, i) => !draft.indexes.includes(i)), checked],
          currentTextPart: undefined,
          currentReasoningPart: undefined,
          finishReason: undefined,
        }
        const partial: Message = { id: targetMsg.id, role: 'assistant', contentParts: draftParts }
        const review: Message = {
          id: `${targetMsg.id}-review`,
          role: 'user',
          contentParts: [{ type: 'text', text: buildFollowUp(last.report) }],
        }
        const continuation = await convertToModelMessages([partial, review], {
          modelSupportVision: model.isSupportVision(),
          toolMedia,
          preserveReasoning: settings.provider === ModelProviderEnum.DeepSeek,
          toolsOnDemand: callForm,
        })
        await consume(
          model.chatStream([...coreMessages, ...continuation], chatOptions) as AsyncGenerator<ModelStreamPart<ToolSet>>
        )
      } else {
        // the check did not work: the draft stays as the answer, with the reason on the card
        const failed = passPart('error', {
          error: last?.error ?? 'The check produced no report.',
          [TOOL_RESULT_UI_KEY]: last?.[TOOL_RESULT_UI_KEY],
        })
        processorState = { ...processorState, contentParts: [...draftParts, failed] }
        show(processorState.contentParts)
      }
    }

    for (const part of processorState.contentParts) {
      if (part.type === 'reasoning' && part.startTime && !part.duration) {
        part.duration = Date.now() - part.startTime
      }
    }

    targetMsg = {
      ...targetMsg,
      generating: false,
      cancel: undefined,
      contentParts: [
        ...infoParts,
        ...processorState.contentParts,
        ...getStepLimitInfoPart(processorState.finishReason, maxSteps),
      ],
      // shown when the provider does not say: the text, the tool calls, and what goes around them
      tokensUsed:
        targetMsg.tokensUsed ??
        conversationTokens +
          estimateTokensFromMessages([targetMsg]) +
          estimateToolCallTokens(contextSent, toolResults) +
          estimateToolCallTokens([targetMsg], 'all') +
          tokensAround,
      status: [],
      finishReason: processorState.finishReason,
      usage: processorState.usage,
      // a stream that was stopped ends without an error
      cost: meter.finish(controller.signal.aborted),
    }
    // a number of an earlier answer's source is kept with what it means
    targetMsg = { ...targetMsg, sources: sources?.takenBy(targetMsg) }

    await persistStreamingMessage(sessionId, targetMsg, { refreshCounting: true })
    appleAppStore.tickAfterMessageGenerated()
    notifyReplyDone({ sessionId, userMessage: answeredUserMessage, message: targetMsg, status: 'done' })
  } catch (err: unknown) {
    if (controller.signal.aborted) {
      targetMsg = {
        ...targetMsg,
        contentParts: cancelUnfinishedToolCalls(targetMsg.contentParts ?? []),
        generating: false,
        cancel: undefined,
        status: [],
        cost: meter.finish(true),
      }
      await persistStreamingMessage(sessionId, targetMsg, { refreshCounting: true })
      notifyReplyDone({ sessionId, userMessage: answeredUserMessage, message: targetMsg, status: 'aborted' })
      return
    }

    // The server rejected the tool definitions: drop tool_use for this model and retry once,
    // which routes web search / KB through the prompt-engineering fallback instead.
    if (
      toolsSent &&
      !options?.toolsUnsupportedRetry &&
      isToolsUnsupportedError(err) &&
      disableModelToolUse(settings.provider, settings.modelId)
    ) {
      log.info(`model ${settings.provider}/${settings.modelId} rejected tools, retrying without tool_use`)
      return orchestrateGeneration(sessionId, originalTargetMsg, { ...options, toolsUnsupportedRetry: true })
    }

    targetMsg = {
      ...handleGenerationError(err, targetMsg, settings),
      cost: meter.finish(getMessageText(targetMsg).length > 0),
    }
    await persistStreamingMessage(sessionId, targetMsg, { refreshCounting: true })
    notifyReplyDone({ sessionId, userMessage: answeredUserMessage, message: targetMsg, status: 'error' })
  }
}
