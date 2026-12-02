import { ModelProviderEnum, ModelProviderType, type ProviderModelInfo } from '@shared/types'
import { useMemo } from 'react'
import { useSettingsStore } from '@/stores/settingsStore'
import { useProviders } from './useProviders'

export interface ImageModelOption {
  modelId: string
  displayName: string
}

export interface ImageModelGroup {
  label: string
  providerId: string
  isCustom?: boolean
  models: ImageModelOption[]
}

function manualImageModelToOption(model: ProviderModelInfo): ImageModelOption {
  return {
    modelId: model.modelId,
    displayName: model.nickname || model.modelId,
  }
}

function mergeImageModels(remoteModels: ImageModelOption[], manualModels: ImageModelOption[]): ImageModelOption[] {
  const modelsById = new Map<string, ImageModelOption>()
  for (const model of remoteModels) {
    modelsById.set(model.modelId, model)
  }
  for (const model of manualModels) {
    modelsById.set(model.modelId, {
      ...modelsById.get(model.modelId),
      ...model,
    })
  }
  return [...modelsById.values()]
}

/**
 * Image models offered for a provider before the user adds any. Rebox: Chatbox asked
 * api.chatboxai.app for this list; it is built in now, and models the user adds with the image
 * type are merged in.
 */
const BUILTIN_IMAGE_MODELS: Partial<Record<ModelProviderEnum, ImageModelOption[]>> = {
  [ModelProviderEnum.OpenAI]: [
    { modelId: 'gpt-image-1.5', displayName: 'GPT Image 1.5' },
    { modelId: 'gpt-image-1', displayName: 'GPT Image 1' },
    { modelId: 'gpt-image-1-mini', displayName: 'GPT Image 1 Mini' },
  ],
  [ModelProviderEnum.Gemini]: [
    { modelId: 'gemini-3-pro-image-preview', displayName: 'Gemini 3 Pro Image' },
    { modelId: 'gemini-2.5-flash-image', displayName: 'Gemini 2.5 Flash Image' },
  ],
}

export function useProviderImageModels(provider: ModelProviderEnum, enabled: boolean): ImageModelOption[] {
  return enabled ? (BUILTIN_IMAGE_MODELS[provider] ?? []) : []
}

export function useImageModelGroups(): ImageModelGroup[] {
  const { providers } = useProviders()
  const providerSettingsMap = useSettingsStore((state) => state.providers)

  const openAIProvider = providers.find((p) => p.id === ModelProviderEnum.OpenAI)
  const geminiProvider = providers.find((p) => p.id === ModelProviderEnum.Gemini)
  const openRouterProvider = providers.find((p) => p.id === ModelProviderEnum.OpenRouter)
  const customGeminiProviders = providers.filter((p) => p.isCustom && p.type === ModelProviderType.Gemini)

  const openAIImageModels = useProviderImageModels(ModelProviderEnum.OpenAI, !!openAIProvider)
  const geminiImageModels = useProviderImageModels(
    ModelProviderEnum.Gemini,
    !!geminiProvider || customGeminiProviders.length > 0
  )

  return useMemo(() => {
    const groups: ImageModelGroup[] = []
    if (geminiProvider) {
      const manualModels = (providerSettingsMap?.[geminiProvider.id]?.models || [])
        .filter((model) => model.type === 'image')
        .map(manualImageModelToOption)
      const models = mergeImageModels(geminiImageModels, manualModels)
      if (models.length > 0) {
        groups.push({
          label: geminiProvider.name,
          providerId: geminiProvider.id,
          models,
        })
      }
    }

    for (const provider of customGeminiProviders) {
      const manualModels = (providerSettingsMap?.[provider.id]?.models || [])
        .filter((model) => model.type === 'image')
        .map(manualImageModelToOption)
      const models = mergeImageModels(geminiImageModels, manualModels)
      if (models.length > 0) {
        groups.push({
          label: provider.name,
          providerId: provider.id,
          isCustom: true,
          models,
        })
      }
    }

    if (openAIProvider) {
      const manualModels = (providerSettingsMap?.[openAIProvider.id]?.models || [])
        .filter((model) => model.type === 'image')
        .map(manualImageModelToOption)
      const models = mergeImageModels(openAIImageModels, manualModels)
      if (models.length > 0) {
        groups.push({
          label: openAIProvider.name,
          providerId: openAIProvider.id,
          models,
        })
      }
    }

    // OpenRouter: models marked as image type (no remote manifest)
    if (openRouterProvider) {
      const models = (providerSettingsMap?.[openRouterProvider.id]?.models || [])
        .filter((model) => model.type === 'image')
        .map(manualImageModelToOption)
      if (models.length > 0) {
        groups.push({
          label: openRouterProvider.name,
          providerId: openRouterProvider.id,
          models,
        })
      }
    }

    return groups
  }, [
    openAIProvider,
    geminiProvider,
    openRouterProvider,
    customGeminiProviders,
    providerSettingsMap,
    openAIImageModels,
    geminiImageModels,
  ])
}
