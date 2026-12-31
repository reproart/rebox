import { requestAsText } from '@shared/request-summary'

/**
 * The full requests of the last answers, for "What the model saw". In memory only: written with every answer, the
 * files and notes in them would be stored again and again, and would stay after the original was deleted.
 */
export const SNAPSHOTS_KEPT = 5
const TEXT_MAX = 2_000_000

const kept = new Map<string, string>()

/** Kept as text, so that the pictures of the request are not held in memory with it */
export function keepRequest(messageId: string, request: Parameters<typeof requestAsText>[0]): void {
  try {
    const text = requestAsText(request)
    kept.delete(messageId)
    kept.set(messageId, text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}\n…` : text)
    for (const id of [...kept.keys()].slice(0, Math.max(0, kept.size - SNAPSHOTS_KEPT))) kept.delete(id)
  } catch (err) {
    console.warn('could not keep the request of an answer', err)
  }
}

export function keptRequest(messageId: string): string | undefined {
  return kept.get(messageId)
}
