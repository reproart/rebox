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

export function isGeminiImageModel(modelId: string): boolean {
  return getImageModelFamily(modelId) === 'gemini'
}

/** GPT Image takes a size, not a ratio; undefined (the model chooses) for "auto" and for models of other makers */
export function openAIImageSize(modelId: string, ratio: string | undefined): `${number}x${number}` | undefined {
  if (getImageModelFamily(modelId) !== 'openai') return undefined
  return ratio === '1:1' ? '1024x1024' : ratio === '3:2' ? '1536x1024' : ratio === '2:3' ? '1024x1536' : undefined
}

export function getRatioOptionsForModel(modelId: string): string[] {
  return RATIO_OPTIONS[getImageModelFamily(modelId)] ?? RATIO_OPTIONS.default
}
