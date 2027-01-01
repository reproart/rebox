import { numberMessages } from '@shared/chat-history'
import { requestOverheadOf } from '@shared/context/request-overhead'
import { estimateToolCallTokens, toolHistoryFor } from '@shared/context/tool-history'
import type { CompactionPoint, Message, SessionSettings, Settings } from '@shared/types'
import { createMessage } from '@shared/types'
import { createModel } from '@/adapters'
import { getTokenizerType } from '@/packages/token-estimation'
import { setCompactionUIState } from '@/stores/atoms/compactionAtoms'
import * as chatStore from '@/stores/chatStore'
import queryClient from '@/stores/queryClient'
import { settingsStore } from '@/stores/settingsStore'
import { sumCachedTokensFromMessages } from '../token'
import { checkOverflow } from './compaction-detector'
import { DEFAULT_KEEP_EXCHANGES, keepBudgetTokens, splitForCompaction } from './compaction-split'
import {
  type ContextTokensCacheValue,
  getContextMessagesForTokenEstimation,
  getContextTokensCacheKey,
  getLatestCompactionBoundaryId,
} from './context-tokens'
import { estimateExchangeTokens } from './exchange-tokens'
import { generateSummaryWithStream } from './summary-generator'

export function getModelContextWindowFromSettings(
  providerId: string | undefined,
  modelId: string | undefined,
  settings: Settings
): number | undefined {
  if (!providerId || !modelId) return undefined
  const providerSettings = settings.providers?.[providerId]
  const model = providerSettings?.models?.find((m) => m.modelId === modelId)
  return model?.contextWindow
}

/** Whether the model of these settings takes tools; a model that cannot be made is taken for one that does */
async function modelUsesTools(settings: SessionSettings): Promise<boolean> {
  try {
    return (await createModel(settings)).isSupportToolUse()
  } catch {
    return true
  }
}

const ongoingCompactions = new Set<string>()

export interface CompactionOptions {
  force?: boolean
}

export interface CompactionResult {
  success: boolean
  compacted: boolean
  error?: Error
  summaryMessageId?: string
}

export function isAutoCompactionEnabled(sessionSettings?: SessionSettings, globalSettings?: Settings): boolean {
  if (sessionSettings?.autoCompaction !== undefined) {
    return sessionSettings.autoCompaction
  }
  return globalSettings?.autoCompaction ?? true
}

export function isCompactionInProgress(sessionId: string): boolean {
  return ongoingCompactions.has(sessionId)
}

export async function needsCompaction(sessionId: string): Promise<boolean> {
  const session = await chatStore.getSession(sessionId)
  if (!session) {
    return false
  }

  const globalSettings = settingsStore.getState().getSettings()

  if (!isAutoCompactionEnabled(session.settings, globalSettings)) {
    return false
  }

  const providerId = session.settings?.provider ?? globalSettings.defaultChatModel?.provider
  const modelId = session.settings?.modelId ?? globalSettings.defaultChatModel?.model
  if (!modelId) {
    return false
  }

  const mergedSettings = await chatStore.getSessionSettings(sessionId)
  const maxContextMessageCount = mergedSettings.maxContextMessageCount ?? Number.MAX_SAFE_INTEGER

  const toolHistory = toolHistoryFor({
    toolResultsInHistory: globalSettings.toolResultsInHistory,
    provider: providerId,
    modelUsesTools: await modelUsesTools({ ...mergedSettings, provider: providerId, modelId }),
  })
  const contextMessages = getContextMessagesForTokenEstimation(session, {
    settings: mergedSettings,
    toolHistory,
    carryOver: {
      keepExchanges: globalSettings.compactionKeepExchanges ?? DEFAULT_KEEP_EXCHANGES,
      budgetTokens: keepBudgetTokens(getModelContextWindowFromSettings(providerId, modelId, globalSettings)),
      toolHistory,
    },
  })
  const model = providerId && modelId ? { provider: providerId, modelId } : undefined
  const tokenizerType = getTokenizerType(model)

  const cacheKey = getContextTokensCacheKey({
    sessionId,
    maxContextMessageCount,
    latestContextMessageId: contextMessages[contextMessages.length - 1]?.id ?? null,
    latestCompactionBoundaryId: getLatestCompactionBoundaryId(session.compactionPoints),
    tokenizerType,
    firstContextMessageId: contextMessages[0]?.id ?? null,
  })

  const overheadTokens = requestOverheadOf(session)
  const cachedResult = queryClient.getQueryData<ContextTokensCacheValue>(cacheKey)
  if (!cachedResult) {
    // L2 cache miss: Use L1 cache aggregation (do NOT trigger calculation tasks)
    const estimatedTokens =
      sumCachedTokensFromMessages(contextMessages) + estimateToolCallTokens(contextMessages, toolHistory.toolResults)
    queryClient.setQueryData(cacheKey, {
      contextTokens: estimatedTokens,
      messageCount: contextMessages.length,
      timestamp: Date.now(),
    })
    const contextWindow = getModelContextWindowFromSettings(providerId, modelId, globalSettings)
    return checkOverflow({
      tokens: estimatedTokens,
      modelId,
      settings: { compactionThreshold: globalSettings.compactionThreshold },
      contextWindow,
      overheadTokens,
    }).isOverflow
  }

  const contextWindow = getModelContextWindowFromSettings(providerId, modelId, globalSettings)
  const overflowResult = checkOverflow({
    tokens: cachedResult.contextTokens,
    modelId,
    settings: { compactionThreshold: globalSettings.compactionThreshold },
    contextWindow,
    overheadTokens,
  })

  return overflowResult.isOverflow
}

export async function runCompactionWithUIState(
  sessionId: string,
  options: CompactionOptions = {}
): Promise<CompactionResult> {
  if (!options.force) {
    const shouldCompact = await needsCompaction(sessionId)
    if (!shouldCompact) {
      return { success: true, compacted: false }
    }
  }

  setCompactionUIState(sessionId, { status: 'running', error: null, streamingText: '' })

  const result = await runCompactionWithStreaming(sessionId)

  if (result.success) {
    setCompactionUIState(sessionId, { status: 'idle', error: null, streamingText: '' })
  } else {
    setCompactionUIState(sessionId, {
      status: 'failed',
      error: result.error?.message ?? 'Compaction failed',
      streamingText: '',
    })
  }

  return result
}

async function runCompactionWithStreaming(sessionId: string): Promise<CompactionResult> {
  if (ongoingCompactions.has(sessionId)) {
    return { success: true, compacted: false }
  }

  ongoingCompactions.add(sessionId)

  try {
    const session = await chatStore.getSession(sessionId)
    if (!session) {
      return { success: false, compacted: false, error: new Error('Session not found') }
    }

    const globalSettings = settingsStore.getState().getSettings()

    const modelId = session.settings?.modelId ?? globalSettings.defaultChatModel?.model
    if (!modelId) {
      return { success: true, compacted: false }
    }

    // Apply maxContextMessageCount to summary input
    const mergedSettings = await chatStore.getSessionSettings(sessionId)
    const maxContextMessageCount = mergedSettings.maxContextMessageCount ?? Number.MAX_SAFE_INTEGER
    // The summary is written from what was said: the model that writes it is given no tools, and the results of the
    // calls could be longer than its window.
    const currentContext = getContextMessagesForTokenEstimation(session, {
      settings: mergedSettings,
      keepToolCallRounds: 0,
    })

    // The last few exchanges stay in the context word for word (style, "do the same for the second
    // point"); only what is before them is summarized.
    const providerId = session.settings?.provider ?? globalSettings.defaultChatModel?.provider
    const toolHistory = toolHistoryFor({
      toolResultsInHistory: globalSettings.toolResultsInHistory,
      provider: providerId,
      modelUsesTools: await modelUsesTools({ ...mergedSettings, provider: providerId, modelId }),
    })
    const contextWindow = getModelContextWindowFromSettings(providerId, modelId, globalSettings)
    const split = splitForCompaction(
      session.messages,
      new Set(currentContext.map((m) => m.id)),
      globalSettings.compactionKeepExchanges ?? DEFAULT_KEEP_EXCHANGES,
      // the share is of the window that the conversation has, as in checkOverflow
      keepBudgetTokens(
        contextWindow === undefined ? undefined : Math.max(0, contextWindow - requestOverheadOf(session))
      ),
      (messages) => estimateExchangeTokens(messages, toolHistory)
    )
    const boundaryMessage = split.boundaryIndex >= 0 ? session.messages[split.boundaryIndex] : undefined
    if (!boundaryMessage) {
      return { success: false, compacted: false, error: new Error('No messages to compact') }
    }
    const positionInChat = new Map(session.messages.map((m, i) => [m.id, i]))
    const summarized =
      split.tailStart === -1
        ? currentContext
        : currentContext.filter((m) => (positionInChat.get(m.id) ?? -1) < split.tailStart)

    const summaryResult = await generateSummaryWithStream({
      sessionId,
      messages: summarized,
      sessionSettings: session.settings,
      messageNumbers: numberMessages(session.messages),
      onStreamUpdate: (text) => {
        setCompactionUIState(sessionId, { streamingText: text })
      },
    })

    if (!summaryResult.success || !summaryResult.summary) {
      return {
        success: false,
        compacted: false,
        error: summaryResult.error ?? new Error('Failed to generate summary'),
      }
    }

    const summaryMessage = createMessage('assistant', summaryResult.summary)
    summaryMessage.isSummary = true

    const newCompactionPoint: CompactionPoint = {
      summaryMessageId: summaryMessage.id,
      boundaryMessageId: boundaryMessage.id,
      createdAt: Date.now(),
    }

    await chatStore.updateSessionWithMessages(sessionId, (currentSession) => {
      if (!currentSession) {
        throw new Error('Session not found during update')
      }

      // The summary stands where the summarized part ends, above the kept exchanges; with none kept it
      // stays at the end, as before.
      const boundaryAt = currentSession.messages.findIndex((m) => m.id === boundaryMessage.id)
      const at = split.tailStart === -1 || boundaryAt === -1 ? currentSession.messages.length : boundaryAt + 1
      const updatedMessages: Message[] = [
        ...currentSession.messages.slice(0, at),
        summaryMessage,
        ...currentSession.messages.slice(at),
      ]
      const updatedCompactionPoints: CompactionPoint[] = [
        ...(currentSession.compactionPoints ?? []),
        newCompactionPoint,
      ]

      return {
        ...currentSession,
        messages: updatedMessages,
        compactionPoints: updatedCompactionPoints,
      }
    })

    return {
      success: true,
      compacted: true,
      summaryMessageId: summaryMessage.id,
    }
  } catch (error) {
    return {
      success: false,
      compacted: false,
      error: error instanceof Error ? error : new Error(String(error)),
    }
  } finally {
    ongoingCompactions.delete(sessionId)
  }
}
