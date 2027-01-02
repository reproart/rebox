export type ImageModelFamily = 'gemini' | 'openai' | 'seedream'

const RATIO_OPTIONS: Record<ImageModelFamily | 'default', string[]> = {
  openai: ['auto', '1:1', '3:2', '2:3'],
  gemini: ['auto', '1:1', '3:2', '2:3', '4:3', '3:4', '4:5', '5:4', '16:9', '9:16', '21:9'],
  seedream: ['auto', '1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16', '21:9'],
  default: ['auto', '1:1', '3:2', '2:3'],
}

export function getImageModelFamily(modelId: string): ImageModelFamily | 'default' {
  if (modelId.includes('gemini') && modelId.includes('image')) return 'gemini'
  if (modelId.startsWith('gpt-image')) return 'openai'
  if (modelId.toLowerCase().includes('seedream')) return 'seedream'
  return 'default'
}

/** The picture model of an account signed in with ChatGPT: which one draws is up to ChatGPT (models/chatgpt-images.ts) */
export const CHATGPT_IMAGE_MODEL = 'chatgpt-image'

/**
 * GPT Image always answers with the picture itself and refuses a request that asks for it (`response_format`). The SDK
 * leaves that out only for the models it knew when it was made.
 */
export function withoutResponseFormat(send: typeof globalThis.fetch): typeof globalThis.fetch {
  return (input, init) => {
    if (typeof init?.body !== 'string') return send(input, init)
    try {
      const { response_format, ...body } = JSON.parse(init.body) as Record<string, unknown>
      if (response_format !== undefined && getImageModelFamily(String(body.model)) === 'openai') {
        return send(input, { ...init, body: JSON.stringify(body) })
      }
    } catch {
      // not JSON: as it is
    }
    return send(input, init)
  }
}

export function isGeminiImageModel(modelId: string): boolean {
  return getImageModelFamily(modelId) === 'gemini'
}

/** GPT Image takes a size, not a ratio; undefined (the model chooses) for "auto" and for models of other makers */
export function openAIImageSize(modelId: string, ratio: string | undefined): `${number}x${number}` | undefined {
  if (getImageModelFamily(modelId) !== 'openai' && modelId !== CHATGPT_IMAGE_MODEL) return undefined
  return ratio === '1:1' ? '1024x1024' : ratio === '3:2' ? '1536x1024' : ratio === '2:3' ? '1024x1536' : undefined
}

export function getRatioOptionsForModel(modelId: string): string[] {
  return RATIO_OPTIONS[getImageModelFamily(modelId)] ?? RATIO_OPTIONS.default
}
