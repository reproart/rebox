/**
 * How close texts are to a query by meaning, for searches whose texts live in the window (the chats). Vectors are kept
 * by the hash of their text for as long as the app runs, so the next search embeds only what is new.
 */
import { createHash } from 'node:crypto'

type Encoder = (text: string) => Float32Array

/** Vectors kept at once (about 100 MB); the oldest go first */
const MAX_CACHED = 100_000
/** The longest text taken whole */
const MAX_TEXT = 4000
/** Making vectors lets other work run after this many texts */
const YIELD_EVERY = 200

export function createScorer(maxCached = MAX_CACHED) {
  const cache = new Map<string, Float32Array>()
  return async function score(encode: Encoder, query: string, texts: string[]): Promise<number[]> {
    const q = encode(query.slice(0, MAX_TEXT))
    const scores: number[] = []
    let made = 0
    for (const full of texts) {
      const text = full.slice(0, MAX_TEXT)
      const key = createHash('sha1').update(text).digest('base64')
      let vec = cache.get(key)
      if (!vec) {
        vec = encode(text)
        cache.set(key, vec)
        if (cache.size > maxCached) cache.delete(cache.keys().next().value as string)
        if (++made % YIELD_EVERY === 0) await new Promise((resolve) => setImmediate(resolve))
      }
      let s = 0
      for (let i = 0; i < vec.length; i++) s += q[i] * vec[i]
      scores.push(s)
    }
    return scores
  }
}
