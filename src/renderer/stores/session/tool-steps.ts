import { DEFAULT_MAX_TOOL_STEPS, type MessageContentParts } from '@shared/types'
import { t } from 'i18next'
import { settingsStore } from '../settingsStore'

/** Max model steps (tool-call rounds) per reply, so a tool loop can't run away. */
export function getMaxToolSteps(): number {
  return settingsStore.getState().mcp.maxToolSteps ?? DEFAULT_MAX_TOOL_STEPS
}

/**
 * The stream ends with finishReason "tool-calls" only when the step limit stopped it
 * right after a tool round; tell the user instead of ending silently.
 */
export function getStepLimitInfoPart(finishReason: string | undefined, maxSteps: number): MessageContentParts {
  if (finishReason !== 'tool-calls') return []
  return [
    {
      type: 'info',
      text: t(
        'Stopped: tool step limit reached ({{count}}). Reply "continue" to let the model go on, or raise the limit in Settings → MCP.',
        { count: maxSteps }
      ),
    },
  ]
}
