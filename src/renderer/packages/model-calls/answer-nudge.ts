import type { MessageContentParts } from '@shared/types'

/**
 * Small models sometimes end a reply with reasoning only: they plan "let me run a script", then
 * stop without calling the tool or writing an answer (or run out of output tokens while thinking).
 * The chat would show an empty reply. In that case Rebox continues once with ANSWER_NUDGE.
 */
export const ANSWER_NUDGE =
  'You stopped without answering. Give your final answer to the user now. If you meant to use a tool, call it now instead of describing it.'

/** True when the reply has no answer text after its last tool call, and nothing else to show */
export function endedWithoutAnswer(parts: MessageContentParts, finishReason: string | undefined): boolean {
  if (finishReason !== 'stop' && finishReason !== 'length') return false
  const lastTool = parts.map((p) => p.type).lastIndexOf('tool-call')
  if (lastTool !== -1 && parts.some((p) => p.type === 'tool-call' && p.state === 'call')) return false
  const after = parts.slice(lastTool + 1)
  if (after.some((p) => p.type === 'image')) return false
  const text = after
    .filter((p) => p.type === 'text')
    .map((p) => p.text)
    .join('')
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, '')
    .trim()
  return text.length === 0
}
