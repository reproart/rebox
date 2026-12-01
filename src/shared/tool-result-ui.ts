/**
 * Tool results can carry data meant only for the chat UI (e.g. an agent's step log) under this key.
 * It is stored with the message and shown in the tool card, but never sent to a model.
 */
export const TOOL_RESULT_UI_KEY = 'rebox_ui'

/** The result without its UI-only part (what a model gets) */
export function stripToolResultUi<T>(result: T): T {
  if (result && typeof result === 'object' && !Array.isArray(result) && TOOL_RESULT_UI_KEY in result) {
    const { [TOOL_RESULT_UI_KEY]: _ui, ...rest } = result as Record<string, unknown>
    return rest as T
  }
  return result
}
