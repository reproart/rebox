import type { JSONValue } from '@ai-sdk/provider'
import type { ReasoningPart } from '@ai-sdk/provider-utils'
import { isSecondPassPart } from '@shared/second-pass'
import { hasMedia, type MediaModelOutput, mediaModelOutput, resultWithNotes } from '@shared/tool-media'
import { stripToolResultUi, TOOL_RESULT_UI_KEY } from '@shared/tool-result-ui'
import type { Message, MessageContentParts, MessageToolCallPart } from '@shared/types'
import type { ModelDependencies } from '@shared/types/adapters'
import type { FilePart, ImagePart, ModelMessage, TextPart, ToolCallPart } from 'ai'
import { compact } from 'lodash'
import { createModelDependencies } from '@/adapters'
import platform from '@/platform'
import { getMessageText } from '../../../shared/utils/message'

// a loaded skill stays too: it is the instructions the model works by, and is short (see shared/skills.ts)
// and so does a document map (see shared/doc-maps.ts): notes that are the memory of a long read, kept short on purpose
const CONDENSED_RESULT_TOOLS = new Set(['delegate_task', 'ask_expert', 'load_skill', 'doc_map_read'])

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
  options?: { preserveReasoning?: boolean }
): Promise<Array<TextPart | FilePart | ToolCallPart | ReasoningPart>> {
  const results: Array<TextPart | FilePart | ToolCallPart | ReasoningPart | null> = await Promise.all(
    contentParts.map(async (c) => {
      if (c.type === 'tool-call') {
        if (c.state === 'call') return null
        return {
          type: 'tool-call' as const,
          toolCallId: c.toolCallId,
          toolName: c.toolName,
          input: c.args,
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

/**
 * Split assistant contentParts into segments around tool-call boundaries and emit
 * the correct message sequence: assistant(pre-tool + tool-call) → tool(result) → assistant(post-tool).
 * This preserves the ordering that providers expect for multi-turn tool use.
 */
/** Results up to this size stay in history verbatim: cheap, and often useful later (listings, short answers). */
export const EPHEMERAL_RESULT_KEEP_CHARS = 1500

function serializedLength(value: unknown): number {
  if (value == null) return 0
  if (typeof value === 'string') return value.length
  try {
    return JSON.stringify(value).length
  } catch {
    return 0
  }
}

/**
 * Stub for a large tool result from an earlier turn. The model keeps its own answer
 * (where it stated what mattered) and can call the tool again if needed.
 */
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

export function omittedToolResultNote(toolName: string, chars: number, toolCallId?: string): string {
  const how = toolCallId
    ? `Read it with read_tool_result(id: "${toolCallId}") if you need it.`
    : 'Call the tool again if you need it.'
  return `[Result of ${toolName} from an earlier turn omitted to save context (${chars} chars). ${how}]`
}

/**
 * A reply that stopped on tool calls (step limit, user stopped it) has no answer that
 * captured its results yet — keep them, so "continue" can pick up where it left off.
 */
export function endedOnToolCalls(message: Message): boolean {
  if (message.role !== 'assistant') return false
  if (message.finishReason === 'tool-calls') return true
  const parts = (message.contentParts || []).filter((p) => p.type !== 'reasoning' && p.type !== 'info')
  const last = parts[parts.length - 1]
  if (!last || last.type !== 'tool-call') return false
  return true
}

async function emitAssistantMessages(
  contentParts: MessageContentParts,
  dependencies: ModelDependencies,
  output: ModelMessage[],
  options?: {
    preserveReasoning?: boolean
    omitLargeToolResults?: boolean
    revertedToolCalls?: Set<string>
    toolMedia?: 'media' | 'note'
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
    // a picture or a sound in the result is judged, and sent, as a note (or, newest results only, as the picture)
    const media = tc.state !== 'error' && hasMedia(result)
    const resultChars = serializedLength(media ? resultWithNotes(result) : result)
    // an agent's report and an expert's answer are already condensed: they stay in later turns
    const omit =
      options?.omitLargeToolResults &&
      resultChars > EPHEMERAL_RESULT_KEEP_CHARS &&
      !CONDENSED_RESULT_TOOLS.has(tc.toolName)
    let toolOutput:
      | { type: 'text'; value: string }
      | { type: 'error-text'; value: string }
      | { type: 'json'; value: JSONValue }
      | MediaModelOutput = omit
      ? { type: 'text' as const, value: omittedToolResultNote(tc.toolName, resultChars, tc.toolCallId) }
      : tc.state === 'error'
        ? { type: 'error-text' as const, value: stringifyErrorResult(result) }
        : media
          ? await mediaModelOutput(
              result,
              options?.toolMedia === 'media' && !options.omitLargeToolResults ? 'media' : 'note',
              async (key) => (await resolveImageData(key, dependencies))?.base64Data ?? null
            )
          : { type: 'json' as const, value: (result ?? null) as JSONValue }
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
          toolName: tc.toolName,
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
  }
): Promise<ModelMessage[]> {
  const dependencies = await createModelDependencies()
  const output: ModelMessage[] = []

  // The newest assistant reply keeps its results if it stopped on tool calls
  let keepResultsIdx = -1
  if (options?.toolResults === 'current-turn') {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') {
        if (endedOnToolCalls(messages[i])) keepResultsIdx = i
        break
      }
    }
  }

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
