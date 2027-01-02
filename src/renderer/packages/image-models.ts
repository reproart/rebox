import { chatGptPlan } from '@shared/oauth'
import { CHATGPT_IMAGE_MODEL } from '@shared/providers/definitions/image-models'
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
    // the earlier ones were shut down in 2026 (developers.openai.com/api/docs/deprecations)
    { modelId: 'gpt-image-2.6-flare', displayName: 'GPT Image 2.6 Flare' },
    { modelId: 'gpt-image-2.6-sunburst', displayName: 'GPT Image 2.6 Sunburst' },
    { modelId: 'gpt-image-2.5-flare', displayName: 'GPT Image 2.5 Flare' },
  ],
  [ModelProviderEnum.Gemini]: [
    { modelId: 'gemini-3-pro-image', displayName: 'Gemini 3 Pro Image' },
    { modelId: 'gemini-3.1-flash-lite-image', displayName: 'Gemini 3.1 Flash Lite Image' },
    { modelId: 'gemini-2.5-flash-image', displayName: 'Gemini 2.5 Flash Image' },
  ],
}

/** Signed in with ChatGPT there is no key, so none of the models of the API: ChatGPT draws by itself, or not at all */
function accountPictures(p: ProviderInfo): ImageModelOption[] | undefined {
  if (p.id !== ModelProviderEnum.OpenAI || p.activeAuthMode !== 'oauth' || !p.oauth?.accessToken) return undefined
  return chatGptPlan(p.oauth.accessToken) === 'free' ? [] : [{ modelId: CHATGPT_IMAGE_MODEL, displayName: 'ChatGPT' }]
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
    const models = accountPictures(p) ?? mergeImageModels(builtin ?? [], own)
    return models.length > 0
      ? [{ label: p.name, providerId: p.id, ...(custom(p) ? { isCustom: true } : {}), models }]
      : []
  })
}

/** The model for the pictures of a chat: the one chosen, while it is still there, or the first of the same provider, or of all */
export function chatPictureModel(
  groups: ImageModelGroup[],
  chosen?: { provider: string; model: string }
): { provider: string; model: string; name: string } | undefined {
  const from = groups.find((g) => g.providerId === chosen?.provider) ?? groups[0]
  const model = from?.models.find((m) => m.modelId === chosen?.model) ?? from?.models[0]
  return from && model ? { provider: from.providerId, model: model.modelId, name: model.displayName } : undefined
}
