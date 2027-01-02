/**
 * What the provider says about its prompt cache: of the input tokens of an answer, how many it took from the cache
 * (`usage.cachedInputTokens`). A provider that does not say gives no number, which is not the same as 0 %.
 * The numbers are for the user to see; they change nothing in a request.
 */

export interface CacheMessage {
  role: string
  generating?: boolean
  timestamp?: number
  usage?: { inputTokens?: number; cachedInputTokens?: number }
}

/** A request shorter than this cannot be cached by every provider (OpenAI starts at 1024): its 0 % says nothing */
export const CACHE_MIN_INPUT = 1000
/** A pause longer than this lets a provider forget the cache whatever we do: a drop after it is not a fault */
export const CACHE_PAUSE_MS = 5 * 60_000
/** A drop is reported when an answer is under this share while the answers before it were over CACHE_GOOD */
export const CACHE_DROPPED = 0.4
export const CACHE_GOOD = 0.7

export interface CacheShare {
  input: number
  cached: number
  /** 0..100 */
  percent: number
}

/** The share of one answer; null when the provider did not say, or the request is too short to tell */
export function cacheShare(m: CacheMessage): CacheShare | null {
  if (m.role !== 'assistant' || m.generating) return null
  const input = m.usage?.inputTokens
  const cached = m.usage?.cachedInputTokens
  if (typeof input !== 'number' || typeof cached !== 'number' || input <= 0) return null
  // a hit is worth showing at any size; a miss only where the provider could have cached it
  if (cached === 0 && input < CACHE_MIN_INPUT) return null
  const c = Math.min(cached, input)
  return { input, cached: c, percent: Math.round((100 * c) / input) }
}

/** The answers that can be judged: not the first of the chat (nothing to hit yet), with a share */
function judged(messages: CacheMessage[]): { message: CacheMessage; share: CacheShare }[] {
  const out: { message: CacheMessage; share: CacheShare }[] = []
  let seenAnswer = false
  for (const message of messages) {
    if (message.role !== 'assistant' || message.generating) continue
    const first = !seenAnswer
    seenAnswer = true
    if (first) continue
    const share = cacheShare(message)
    if (share) out.push({ message, share })
  }
  return out
}

/** The share over the last `n` judged answers (their cached tokens over their input tokens); null when there are none */
export function recentCache(messages: CacheMessage[], n = 5): { percent: number; answers: number } | null {
  const last = judged(messages).slice(-n)
  if (last.length === 0) return null
  const input = last.reduce((a, x) => a + x.share.input, 0)
  const cached = last.reduce((a, x) => a + x.share.cached, 0)
  return { percent: Math.round((100 * cached) / input), answers: last.length }
}

/**
 * The last answer lost the cache the answers before it had, without a pause that explains it: `before` is the share of
 * up to three answers before it, `after` its own. Null when nothing like that happened.
 */
export function cacheDrop(messages: CacheMessage[]): { before: number; after: number } | null {
  const all = judged(messages)
  const lastAnswer = [...messages].reverse().find((m) => m.role === 'assistant' && !m.generating)
  const last = all.at(-1)
  if (!last || last.message !== lastAnswer) return null
  const before = all.slice(-4, -1)
  if (before.length === 0) return null
  const input = before.reduce((a, x) => a + x.share.input, 0)
  const cached = before.reduce((a, x) => a + x.share.cached, 0)
  const was = Math.round((100 * cached) / input)
  if (was < CACHE_GOOD * 100 || last.share.percent >= CACHE_DROPPED * 100) return null
  const prev = before.at(-1)?.message.timestamp
  const now = last.message.timestamp
  if (prev !== undefined && now !== undefined && now - prev > CACHE_PAUSE_MS) return null
  return { before: was, after: last.share.percent }
}

/**
 * How long the next request is at least, by what the provider counted for the last answer and not by our estimate, which
 * can be a third too low. Only an answer of one step tells it (`usage` is the sum of the steps), and only one that is
 * still in the context. Null when there is none.
 */
export function countedPrompt(
  messages: (CacheMessage & {
    id: string
    contentParts?: { type: string }[]
    isSummary?: boolean
    usage?: { outputTokens?: number }
  })[],
  inContext: ReadonlySet<string>
): number | null {
  for (const m of [...messages].reverse()) {
    if (m.role !== 'assistant' || m.generating) continue
    if (!inContext.has(m.id)) return null
    // the chat was compressed after it: the request was longer than the next one is
    if (messages.some((x) => x.isSummary && (x.timestamp ?? 0) > (m.timestamp ?? 0))) return null
    const input = m.usage?.inputTokens
    if (typeof input !== 'number' || input <= 0 || m.contentParts?.some((p) => p.type === 'tool-call')) continue
    return input + (m.usage?.outputTokens ?? 0)
  }
  return null
}
