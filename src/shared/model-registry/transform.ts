import { PROVIDER_ID_MAP, REVERSE_PROVIDER_MAP } from './provider-mapping'
import type { ModelPrice } from '../spending'
import type {
  ModelMetadata,
  ModelRegistryData,
  ModelsDevModelEntry,
  ModelsDevResponse,
  ProviderModelRegistry,
} from './types'

/** Undefined when the catalogue does not say: that is not the same as free */
function transformPrice(cost: ModelsDevModelEntry['cost'] | undefined): ModelPrice | undefined {
  if (typeof cost?.input !== 'number' || typeof cost.output !== 'number') return undefined
  const cache = (c: { cache_read?: number; cache_write?: number }) => ({
    ...(typeof c.cache_read === 'number' ? { cacheRead: c.cache_read } : {}),
    ...(typeof c.cache_write === 'number' ? { cacheWrite: c.cache_write } : {}),
  })
  const tiers = (cost.tiers ?? []).flatMap((t) =>
    t.tier?.type === 'context' && typeof t.tier.size === 'number'
      ? [{ over: t.tier.size, input: t.input, output: t.output, ...cache(t) }]
      : []
  )
  return {
    input: cost.input,
    output: cost.output,
    ...cache(cost),
    ...(typeof cost.reasoning === 'number' && cost.reasoning !== cost.output ? { reasoning: cost.reasoning } : {}),
    ...(tiers.length > 0 ? { tiers } : {}),
  }
}

/**
 * Transform a single models.dev model entry into our internal ModelMetadata format.
 */
export function transformModelEntry(entry: ModelsDevModelEntry): ModelMetadata {
  const capabilities: ModelMetadata['capabilities'] = []

  if (entry.tool_call) {
    capabilities.push('tool_use')
  }
  if (entry.reasoning) {
    capabilities.push('reasoning')
  }
  if (entry.modalities?.input?.some((m) => ['image', 'video'].includes(m))) {
    capabilities.push('vision')
  }

  // Determine type based on model name/family heuristics
  let type: ModelMetadata['type'] = 'chat'
  const idLower = entry.id.toLowerCase()
  if (idLower.includes('embed')) {
    type = 'embedding'
  } else if (idLower.includes('rerank')) {
    type = 'rerank'
  }

  const price = transformPrice(entry.cost)

  return {
    modelId: entry.id,
    name: entry.name,
    type,
    capabilities,
    contextWindow: entry.limit?.context ?? 0,
    maxOutput: entry.limit?.output ?? 0,
    ...(price ? { price } : {}),
    family: entry.family,
    releaseDate: entry.release_date,
    status: entry.status,
  }
}

/**
 * Transform a models.dev provider's models into a ProviderModelRegistry.
 */
export function transformProviderModels(models: Record<string, ModelsDevModelEntry>): ProviderModelRegistry {
  const registry: ProviderModelRegistry = {}

  for (const [modelId, entry] of Object.entries(models)) {
    if (!entry || !modelId) continue
    registry[modelId] = transformModelEntry(entry)
  }

  return registry
}

/**
 * Transform the full models.dev API response into our internal ModelRegistryData format.
 * Only processes providers that have a mapping in PROVIDER_ID_MAP.
 */
export function transformFullResponse(response: ModelsDevResponse): ModelRegistryData {
  const registry: ModelRegistryData = {}

  for (const [modelsDevId, providerEntry] of Object.entries(response)) {
    if (!providerEntry?.models) continue

    // Check if this models.dev provider maps to any Chatbox providers
    const chatboxIds = REVERSE_PROVIDER_MAP[modelsDevId]
    if (!chatboxIds || chatboxIds.length === 0) continue

    const providerModels = transformProviderModels(providerEntry.models)

    // Assign to all Chatbox provider IDs that map to this models.dev provider
    for (const chatboxId of chatboxIds) {
      registry[chatboxId] = providerModels
    }
  }

  return registry
}

/**
 * Extract a flat map of modelId -> contextWindow from the full registry.
 * Used for backward compatibility with the old model-context module.
 */
export function extractContextWindows(registry: ModelRegistryData): Record<string, number> {
  const result: Record<string, number> = {}

  for (const providerRegistry of Object.values(registry)) {
    for (const [modelId, meta] of Object.entries(providerRegistry)) {
      if (meta.contextWindow > 0) {
        result[modelId] = meta.contextWindow
      }
    }
  }

  return result
}
