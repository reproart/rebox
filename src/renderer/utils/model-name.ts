/**
 * A message stores its model as "Provider (model)", e.g. "DeepSeek API (DeepSeek V4.1 Flash 1017)".
 * Under a reply only the model is wanted: the provider and the brackets are noise.
 */
export function shortModelName(stored: string | undefined): string {
  if (!stored) return 'unknown'
  const match = /^.+? \((.+)\)$/.exec(stored.trim())
  return match ? match[1] : stored
}
