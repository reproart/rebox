import { settingsStore } from '../settingsStore'

/**
 * Removes `tool_use` from a saved model's capabilities, e.g. after the server rejected tool definitions.
 * Returns true if the saved model was changed.
 */
export function disableModelToolUse(providerId: string | undefined, modelId: string | undefined): boolean {
  if (!providerId || !modelId) return false
  let changed = false
  settingsStore.getState().setSettings((draft) => {
    const model = draft.providers?.[providerId]?.models?.find((m) => m.modelId === modelId)
    if (model?.capabilities?.includes('tool_use')) {
      model.capabilities = model.capabilities.filter((c) => c !== 'tool_use')
      changed = true
    }
  })
  return changed
}
