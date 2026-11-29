// OpenRouter Image API: https://openrouter.ai/docs/api/api-reference/images/generate-an-image
// New image models (e.g. Seedream 5.5) are only available here, not via chat completions.
export const OPENROUTER_IMAGES_URL = 'https://openrouter.ai/api/v1/images'

export interface OpenRouterImageRequest {
  model: string
  prompt: string
  n: 1
  response_format: 'b64_json'
  aspect_ratio?: string
  input_references?: { type: 'image_url'; image_url: { url: string } }[]
}

interface OpenRouterImageResponse {
  data?: { b64_json?: string; url?: string; media_type?: string }[]
}

export function buildOpenRouterImageRequest(params: {
  modelId: string
  prompt: string
  aspectRatio?: string
  images?: { imageUrl: string }[]
}): OpenRouterImageRequest {
  const body: OpenRouterImageRequest = {
    model: params.modelId,
    prompt: params.prompt,
    // Many providers (Seedream included) accept only n=1; callers loop for more images.
    n: 1,
    response_format: 'b64_json',
  }
  if (params.aspectRatio && params.aspectRatio !== 'auto') {
    body.aspect_ratio = params.aspectRatio
  }
  if (params.images?.length) {
    body.input_references = params.images.map((image) => ({ type: 'image_url', image_url: { url: image.imageUrl } }))
  }
  return body
}

function guessImageMediaType(base64: string): string {
  if (base64.startsWith('iVBOR')) return 'image/png'
  if (base64.startsWith('/9j/')) return 'image/jpeg'
  if (base64.startsWith('UklGR')) return 'image/webp'
  if (base64.startsWith('R0lGOD')) return 'image/gif'
  return 'image/png'
}

/** Converts an Image API response into data URLs (or signed URLs when no base64 is returned). */
export function parseOpenRouterImageResponse(json: unknown): string[] {
  const data = (json as OpenRouterImageResponse | null)?.data
  if (!Array.isArray(data)) return []
  const images: string[] = []
  for (const item of data) {
    const b64 = item?.b64_json?.trim()
    if (b64) {
      images.push(b64.startsWith('data:') ? b64 : `data:${item.media_type || guessImageMediaType(b64)};base64,${b64}`)
    } else if (item?.url) {
      images.push(item.url)
    }
  }
  return images
}
