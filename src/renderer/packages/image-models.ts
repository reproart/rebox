import { ModelProviderEnum, ModelProviderType, type ProviderInfo, type ProviderModelInfo } from '@shared/types'

/** The picture models the user can choose from: on the picture page, and for the pictures in a chat */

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
    { modelId: 'gemini-3-pro-image', displayName: 'Gemini 3 Pro Image' },
    { modelId: 'gemini-3.1-flash-lite-image', displayName: 'Gemini 3.1 Flash Lite Image' },
    { modelId: 'gemini-2.5-flash-image', displayName: 'Gemini 2.5 Flash Image' },
  ],
}

const OPENAI_TYPES: string[] = [ModelProviderType.OpenAI, ModelProviderType.OpenAIResponses]

/** Of the providers that are set up: the built-in models of OpenAI and Gemini, and all that the user marked as picture models */
export function imageModelGroups(providers: ProviderInfo[]): ImageModelGroup[] {
  const custom = (p: ProviderInfo) => p.isCustom === true
  const order = [
    providers.filter((p) => p.id === ModelProviderEnum.Gemini),
    providers.filter((p) => custom(p) && p.type === ModelProviderType.Gemini),
    providers.filter((p) => p.id === ModelProviderEnum.OpenAI),
    providers.filter((p) => p.id === ModelProviderEnum.OpenRouter),
    // a server of one's own that speaks the API of OpenAI
    providers.filter((p) => custom(p) && OPENAI_TYPES.includes(p.type)),
  ].flat()
  return order.flatMap((p) => {
    const builtin =
      custom(p) && p.type === ModelProviderType.Gemini
        ? BUILTIN_IMAGE_MODELS[ModelProviderEnum.Gemini]
        : BUILTIN_IMAGE_MODELS[p.id as ModelProviderEnum]
    const own = (p.models ?? []).filter((m) => m.type === 'image').map(manualImageModelToOption)
    const models = mergeImageModels(builtin ?? [], own)
    return models.length > 0
      ? [{ label: p.name, providerId: p.id, ...(custom(p) ? { isCustom: true } : {}), models }]
      : []
  })
}

/** The model for the pictures of a chat: the one chosen, while it is still there, or the first */
export function chatPictureModel(
  groups: ImageModelGroup[],
  chosen?: { provider: string; model: string }
): { provider: string; model: string; name: string } | undefined {
  const group = groups.find(
    (g) => g.providerId === chosen?.provider && g.models.some((m) => m.modelId === chosen.model)
  )
  const from = group ?? groups[0]
  const model = group ? group.models.find((m) => m.modelId === chosen?.model) : from?.models[0]
  return from && model ? { provider: from.providerId, model: model.modelId, name: model.displayName } : undefined
}
