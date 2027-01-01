import { type RequestPart, requestParts } from '@shared/request-parts'

/**
 * The full requests of the last answers, for "What the model saw". In memory only: written with every answer, the
 * files and notes in them would be stored again and again, and would stay after the original was deleted.
 */
export const SNAPSHOTS_KEPT = 5
const TEXT_MAX = 2_000_000

const kept = new Map<string, RequestPart[]>()

/** Kept as text, so that the pictures of the request are not held in memory with it */
export function keepRequest(messageId: string, request: Parameters<typeof requestParts>[0]): void {
  try {
    const parts = requestParts(request).map((p) =>
      p.text.length > TEXT_MAX ? { ...p, text: `${p.text.slice(0, TEXT_MAX)}\n…` } : p
    )
    kept.delete(messageId)
    kept.set(messageId, parts)
    for (const id of [...kept.keys()].slice(0, Math.max(0, kept.size - SNAPSHOTS_KEPT))) kept.delete(id)
  } catch (err) {
    console.warn('could not keep the request of an answer', err)
  }
}

export function keptRequest(messageId: string): RequestPart[] | undefined {
  return kept.get(messageId)
}
