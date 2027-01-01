import type { JSONValue } from '@ai-sdk/provider'
import type { ReasoningPart } from '@ai-sdk/provider-utils'
import { resultStandIn, unfinishedReplyIndex } from '@shared/context/tool-history'
import { isSecondPassPart } from '@shared/second-pass'
import { DRAW_PICTURE_TOOL, isDrawing } from '@shared/pictures'
import { hasMedia, type MediaModelOutput, mediaModelOutput, mediaModelOutputSync } from '@shared/tool-media'
import { mediated } from '@shared/tools-on-demand'
import { stripToolResultUi, TOOL_RESULT_UI_KEY } from '@shared/tool-result-ui'
import type { Message, MessageContentParts, MessageToolCallPart } from '@shared/types'
import type { ModelDependencies } from '@shared/types/adapters'
import type { FilePart, ImagePart, ModelMessage, TextPart, ToolCallPart } from 'ai'
import { compact } from 'lodash'
import { createModelDependencies } from '@/adapters'
import platform from '@/platform'
import { getMessageText } from '../../../shared/utils/message'

async function resolveImageData(
  storageKey: string,
  dependencies: ModelDependencies
): Promise<{ base64Data: string; mediaType: string } | null> {
  try {
    const imageData = await dependencies.storage.getImage(storageKey)
    if (!imageData) return null
    return {
      base64Data: imageData.replace(/^data:image\/[^;]+;base64,/, ''),
      mediaType: imageData.match(/^data:([^;]+)/)?.[1] || 'image/png',
    }
  } catch {
    return null
  }
}

function stringifyErrorResult(result: unknown): string {
  if (result == null) return 'Tool call failed'
  if (typeof result === 'string') return result
  if (typeof result === 'object') {
    const obj = result as Record<string, unknown>
    if (typeof obj.message === 'string') return obj.message
    if (typeof obj.error === 'string') return obj.error
    try {
      return JSON.stringify(result)
    } catch {
      /* fall through */
    }
  }
  return String(result)
}

async function convertContentParts<T extends TextPart | ImagePart | FilePart>(
  contentParts: MessageContentParts,
  imageType: 'image' | 'file',
  dependencies: ModelDependencies,
  options?: { modelSupportVision: boolean }
): Promise<T[]> {
  return compact(
    await Promise.all(
      contentParts.map(async (c) => {
        if (c.type === 'text') {
          return { type: 'text', text: c.text } as T
        } else if (c.type === 'image') {
          if (options?.modelSupportVision === false) {
            return { type: 'text', text: `This is an image, OCR Result: \n${c.ocrResult}` } as T
          }
          const resolved = await resolveImageData(c.storageKey, dependencies)
          if (!resolved) return null
          if (imageType === 'image') {
            return { type: 'image', image: resolved.base64Data, mediaType: resolved.mediaType } as T
          }
          return { type: 'file', data: resolved.base64Data, mediaType: resolved.mediaType } as T
        }
        return null
      })
    )
  )
}

async function convertUserContentParts(
  contentParts: MessageContentParts,
  dependencies: ModelDependencies,
  options?: { modelSupportVision: boolean }
): Promise<Array<TextPart | ImagePart>> {
  return convertContentParts<TextPart | ImagePart>(contentParts, 'image', dependencies, options)
}

async function convertAssistantContentParts(
  contentParts: MessageContentParts,
  dependencies: ModelDependencies,
  options?: { preserveReasoning?: boolean; toolsOnDemand?: boolean | 'text' }
): Promise<Array<TextPart | FilePart | ToolCallPart | ReasoningPart>> {
  const results: Array<TextPart | FilePart | ToolCallPart | ReasoningPart | null> = await Promise.all(
    contentParts.map(async (c) => {
      if (c.type === 'tool-call') {
        if (c.state === 'call') return null
        return {
          type: 'tool-call' as const,
          toolCallId: c.toolCallId,
          ...(options?.toolsOnDemand
            ? mediated(c, options.toolsOnDemand === 'text')
            : { toolName: c.toolName, input: c.args }),
        } satisfies ToolCallPart
      }
      if (c.type === 'text') {
        return { type: 'text', text: c.text } as TextPart
      }
      // Reasoning is opt-in per provider. DeepSeek V4 thinking mode requires it on every
      // assistant turn, but other providers reject (xAI Grok 400s on unknown
      // `reasoning_content`) or merge it into text content (Mistral concatenates without
      // a separator). Default off keeps prior behavior; orchestration enables it for DeepSeek.
      if (c.type === 'reasoning') {
        if (!options?.preserveReasoning || !c.text) return null
        return { type: 'reasoning', text: c.text } satisfies ReasoningPart
      }
      if (c.type === 'image') {
        const resolved = await resolveImageData(c.storageKey, dependencies)
        if (!resolved) return null
        return { type: 'file', data: resolved.base64Data, mediaType: resolved.mediaType } as FilePart
      }
      return null
    })
  )
  return results.filter((r): r is TextPart | FilePart | ToolCallPart | ReasoningPart => r !== null)
}

export const REVERTED_NOTE =
  '[Afterwards the user reverted this change with Revert: the file (or files) are back as they were before this call.]'

/** Tool calls in these messages whose file change was reverted (asks the Files server's undo store) */
export async function findRevertedToolCalls(messages: Message[]): Promise<Set<string>> {
  const reverted = new Set<string>()
  if (!platform.filesUndoStatus) return reverted
  const checks: Promise<void>[] = []
  for (const message of messages) {
    if (message.role !== 'assistant') continue
    for (const part of message.contentParts ?? []) {
      if (part.type !== 'tool-call') continue
      const raw = (
        part.result as Record<string, { undo?: { id?: string } | { id?: string }[] } | undefined> | undefined
      )?.[TOOL_RESULT_UI_KEY]?.undo
      // a script that wrote several files has one record for each; the call counts as reverted when all are
      const ids = (Array.isArray(raw) ? raw : raw ? [raw] : []).map((u) => u.id).filter((id): id is string => !!id)
      if (ids.length === 0) continue
      const { toolCallId } = part
      checks.push(
        Promise.all(ids.map((id) => platform.filesUndoStatus?.(id)))
          .then((statuses) => {
            if (statuses.every((status) => status === 'reverted')) reverted.add(toolCallId)
          })
          .catch(() => undefined)
      )
    }
  }
  await Promise.all(checks)
  return reverted
}

/**
 * A result of an earlier turn in the form it had in its own (the toModelOutput of its tool, or the SDK's own rule): a
 * provider's cache reaches up to the first difference, so a result that came as text and went back as JSON made it read
 * all that follows anew.
 */
function laterOutput(
  toolName: string,
  result: unknown
): { type: 'text' | 'error-text'; value: string } | { type: 'json'; value: JSONValue } | MediaModelOutput {
  if (typeof result === 'string') return { type: 'text', value: result }
  if (toolName === 'delegate_task') {
    const { report, error } = (result ?? {}) as { report?: string; error?: string }
    return error ? { type: 'error-text', value: error } : { type: 'text', value: report ?? '(no report)' }
  }
  if (toolName === DRAW_PICTURE_TOOL) return mediaModelOutputSync(result, 'note')
  // an MCP result: its parts as they are, text by text
  if (toolName.startsWith('mcp__') && Array.isArray((result as { content?: unknown } | null)?.content))
    return mediaModelOutputSync(result, 'media')
  return { type: 'json', value: (result ?? null) as JSONValue }
}

/**
 * Split assistant contentParts into segments around tool-call boundaries and emit
 * the correct message sequence: assistant(pre-tool + tool-call) → tool(result) → assistant(post-tool).
 * This preserves the ordering that providers expect for multi-turn tool use.
 */
async function emitAssistantMessages(
  contentParts: MessageContentParts,
  dependencies: ModelDependencies,
  output: ModelMessage[],
  options?: {
    preserveReasoning?: boolean
    omitLargeToolResults?: boolean
    revertedToolCalls?: Set<string>
    toolMedia?: 'media' | 'note'
    toolsOnDemand?: boolean | 'text'
  }
): Promise<void> {
  const toolCallIndices = contentParts
    .map((c, i) => (c.type === 'tool-call' && c.state !== 'call' ? i : -1))
    .filter((i) => i !== -1)

  if (toolCallIndices.length === 0) {
    const converted = await convertAssistantContentParts(contentParts, dependencies, options)
    if (converted.length > 0) {
      output.push({ role: 'assistant' as const, content: converted })
    }
    return
  }

  let cursor = 0
  for (const tcIdx of toolCallIndices) {
    const segment = contentParts.slice(cursor, tcIdx + 1)
    const converted = await convertAssistantContentParts(segment, dependencies, options)
    if (converted.length > 0) {
      output.push({ role: 'assistant' as const, content: converted })
    }

    const tc = contentParts[tcIdx] as MessageToolCallPart
    const result = stripToolResultUi(tc.result)
    // a large result of an earlier turn is a note, a very large one is cut (see shared/context/tool-history.ts)
    const standIn = resultStandIn(tc, options?.omitLargeToolResults === true)
    // a picture or a sound in the result is sent as a note (or, newest results only, as the picture)
    const media = tc.state !== 'error' && hasMedia(result)
    let toolOutput:
      | { type: 'text'; value: string }
      | { type: 'error-text'; value: string }
      | { type: 'json'; value: JSONValue }
      | MediaModelOutput =
      standIn !== null
        ? { type: 'text' as const, value: standIn }
        : tc.state === 'error'
          ? { type: 'error-text' as const, value: stringifyErrorResult(result) }
          : media
            ? await mediaModelOutput(
                result,
                // a picture it had drawn is told in words: it knows what it asked for, and each one is paid for again
                options?.toolMedia === 'media' && !options.omitLargeToolResults && !isDrawing(tc) ? 'media' : 'note',
                async (key) => (await resolveImageData(key, dependencies))?.base64Data ?? null
              )
            : laterOutput(tc.toolName, result)
    if (options?.revertedToolCalls?.has(tc.toolCallId)) {
      const before =
        toolOutput.type === 'json'
          ? JSON.stringify(toolOutput.value)
          : toolOutput.type === 'content'
            ? toolOutput.value.map((p) => (p.type === 'text' ? p.text : '[image]')).join('\n')
            : toolOutput.value
      toolOutput = { type: 'text', value: `${before}\n\n${REVERTED_NOTE}` }
    }
    output.push({
      role: 'tool' as const,
      content: [
        {
          type: 'tool-result' as const,
          toolCallId: tc.toolCallId,
          toolName: options?.toolsOnDemand ? mediated(tc).toolName : tc.toolName,
          output: toolOutput,
        },
      ],
    })

    cursor = tcIdx + 1
  }

  if (cursor < contentParts.length) {
    const remaining = contentParts.slice(cursor)
    const converted = await convertAssistantContentParts(remaining, dependencies, options)
    if (converted.length > 0) {
      output.push({ role: 'assistant' as const, content: converted })
    }
  }
}

export async function convertToModelMessages(
  messages: Message[],
  options?: {
    modelSupportVision: boolean
    preserveReasoning?: boolean
    /**
     * 'all' (default): every tool result in history is sent in full.
     * 'current-turn': large results from earlier turns are replaced with a short note
     * (the current turn's results live inside the model call, not in `messages`).
     */
    toolResults?: 'all' | 'current-turn'
    /** Tool calls whose file change the user reverted afterwards (see findRevertedToolCalls) */
    revertedToolCalls?: Set<string>
    /** A picture in a saved tool result goes as a picture ('media', the newest results only) or as a note (default) */
    toolMedia?: 'media' | 'note'
    /** the calls go in the form of call_tool (see shared/tools-on-demand.ts) */
    toolsOnDemand?: boolean | 'text'
  }
): Promise<ModelMessage[]> {
  const dependencies = await createModelDependencies()
  const output: ModelMessage[] = []

  // The newest assistant reply keeps its results if it stopped on tool calls
  const keepResultsIdx = options?.toolResults === 'current-turn' ? unfinishedReplyIndex(messages) : -1

  for (const [index, m] of messages.entries()) {
    switch (m.role) {
      case 'system':
        output.push({
          role: 'system' as const,
          content: getMessageText(m),
        })
        break
      case 'user': {
        const contentParts = await convertUserContentParts(m.contentParts || [], dependencies, options)
        output.push({
          role: 'user' as const,
          content: contentParts,
        })
        break
      }
      case 'assistant':
        // the second pass's card (draft and review report) is for the chat window; the final answer stands alone
        await emitAssistantMessages(
          (m.contentParts || []).filter((p) => !isSecondPassPart(p)),
          dependencies,
          output,
          {
            preserveReasoning: options?.preserveReasoning,
            omitLargeToolResults: options?.toolResults === 'current-turn' && index !== keepResultsIdx,
            revertedToolCalls: options?.revertedToolCalls,
            toolMedia: options?.toolMedia,
            toolsOnDemand: options?.toolsOnDemand,
          }
        )
        break
      case 'tool':
        // Tool results are now handled inline from assistant message tool-call parts
        break
      default: {
        const _exhaustiveCheck: never = m.role
        throw new Error(`Unknown role: ${_exhaustiveCheck}`)
      }
    }
  }

  return output
}
