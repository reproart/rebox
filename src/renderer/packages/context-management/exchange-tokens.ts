import { estimateToolCallTokens, type ToolResultsMode } from '@shared/context/tool-history'
import type { Message } from '@shared/types'
import { estimateTokensFromMessages } from '../token'

/**
 * What exchanges take in a request, the tool calls in them included: the size by which they are kept word for word
 * after a compaction or at the start of a new chapter. Without the calls an exchange of many small ones would look
 * short, stay whole, and bring the next compaction at once.
 */
export function estimateExchangeTokens(messages: Message[], toolResults: ToolResultsMode = 'current-turn'): number {
  return estimateTokensFromMessages(messages) + estimateToolCallTokens(messages, toolResults)
}
