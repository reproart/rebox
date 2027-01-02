/**
 * What the models cost. Every step of every model (an answer, each request of its tools, the agent, a chat's name) is
 * priced when it ends, by the prices of that moment, and added to the sums of its chat and of its month. The sums are
 * an estimate by the catalogue of models.dev; a provider that names the amount itself is taken at its word. What has
 * no known price is counted as such and never shown as 0.
 */

/** US dollars for a million tokens */
export interface ModelPrice {
  input: number
  output: number
  cacheRead?: number
  cacheWrite?: number
  reasoning?: number
  /** dearer when the input of a request is over so many tokens */
  tiers?: { over: number; input: number; output: number; cacheRead?: number; cacheWrite?: number }[]
}

export interface StepTokens {
  /** the whole input, what the provider took from its cache and wrote to it included */
  input: number
  cached: number
  written: number
  /** of the written: kept for an hour, which costs more (Claude) */
  writtenHour?: number
  output: number
  /** of the output */
  reasoning: number
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

/** The usage of the AI SDK, or the one kept with an answer; null when the provider did not say */
export function stepTokens(usage: unknown): StepTokens | null {
  const u = usage as {
    inputTokens?: number
    outputTokens?: number
    cachedInputTokens?: number
    reasoningTokens?: number
    inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number }
    /** what the provider said itself: the SDK does not know all of it */
    raw?: {
      cache_creation?: { ephemeral_1h_input_tokens?: number } | null
      input_tokens_details?: { cache_write_tokens?: number } | null
      prompt_tokens_details?: { cache_write_tokens?: number } | null
    }
    outputTokenDetails?: { reasoningTokens?: number }
  } | null
  const input = count(u?.inputTokens)
  const output = count(u?.outputTokens)
  if (!u || (input === 0 && output === 0)) return null
  const cached = Math.min(input, count(u.inputTokenDetails?.cacheReadTokens ?? u.cachedInputTokens))
  const said =
    u.inputTokenDetails?.cacheWriteTokens ??
    u.raw?.input_tokens_details?.cache_write_tokens ??
    u.raw?.prompt_tokens_details?.cache_write_tokens
  const written = Math.min(input - cached, count(said))
  const writtenHour = Math.min(written, count(u.raw?.cache_creation?.ephemeral_1h_input_tokens))
  return {
    input,
    cached,
    written,
    ...(writtenHour > 0 ? { writtenHour } : {}),
    output,
    reasoning: Math.min(output, count(u.outputTokenDetails?.reasoningTokens ?? u.reasoningTokens)),
  }
}

export interface StepCost {
  fresh: number
  cached: number
  output: number
  total: number
  /** what it would have been without the cache */
  uncached: number
}

const M = 1_000_000

/**
 * How near a request is to a dearer price, or how far over it: the whole request then costs more, what is taken from the
 * cache included. Undefined when it is not near, or the model has one price for all lengths.
 */
export function priceStepAhead(
  tokens: number,
  price: ModelPrice | undefined
): { state: 'near' | 'over'; over: number; times: number; from: ModelPrice; to: ModelPrice } | undefined {
  if (!price?.tiers?.length) return undefined
  const tiers = [...price.tiers].sort((a, b) => a.over - b.over)
  const passed = tiers.filter((x) => tokens > x.over).at(-1)
  const next = tiers.find((x) => tokens <= x.over && tokens >= x.over * 0.8)
  const tier = passed ?? next
  if (!tier || price.input <= 0 || tier.input <= price.input) return undefined
  return {
    state: passed ? 'over' : 'near',
    over: tier.over,
    times: Math.round((10 * tier.input) / price.input) / 10,
    from: price,
    to: tier,
  }
}

/** `factor`: the time of the day at a provider that has one (DeepSeek's peak hours) */
export function stepCost(t: StepTokens, price: ModelPrice, factor = 1): StepCost {
  const tier = [...(price.tiers ?? [])].sort((a, b) => b.over - a.over).find((x) => t.input > x.over)
  const p = tier ?? price
  const k = factor / M
  const plain = t.input - t.cached - t.written
  const hour = t.writtenHour ?? 0
  // the catalogue has the price of five minutes; an hour is twice the input
  const fresh = k * (plain * p.input + (t.written - hour) * (p.cacheWrite ?? p.input) + hour * 2 * p.input)
  const cached = k * t.cached * (p.cacheRead ?? p.input)
  const thinking = tier ? p.output : (price.reasoning ?? p.output)
  const output = k * ((t.output - t.reasoning) * p.output + t.reasoning * thinking)
  return { fresh, cached, output, total: fresh + cached + output, uncached: k * t.input * p.input + output }
}

/** Where the money of a step goes, or why there is none */
export type Billing =
  | { kind: 'price'; price: ModelPrice; factor?: number }
  /** a model on the user's own computer or network, or one that is given away */
  | { kind: 'free' }
  | { kind: 'subscription' }
  | { kind: 'unknown' }

/** What is kept with an answer; the schema is in types/session.ts */
export interface AnswerCost {
  /** the answer itself, all its steps */
  usd: number
  fresh?: number
  cached?: number
  output?: number
  uncached?: number
  tokens?: StepTokens
  /** the agent, the expert and the second pass that worked for it */
  helpers?: number
  helperCalls?: number
  /** the provider named the amount */
  exact?: boolean
  /** some step was priced at the peak hours */
  peak?: boolean
  price?: { input: number; output: number }
  /** the answer has no price of its own, or none that is known */
  none?: 'free' | 'subscription' | 'unknown'
  /** it was stopped or failed: what the provider took for the last step is not known */
  cut?: boolean
}

export const costTotal = (c: AnswerCost) => c.usd + (c.helpers ?? 0)

const NO_TOKENS: StepTokens = { input: 0, cached: 0, written: 0, output: 0, reasoning: 0 }
const addTokens = (a: StepTokens, b: StepTokens): StepTokens => ({
  input: a.input + b.input,
  cached: a.cached + b.cached,
  written: a.written + b.written,
  ...((a.writtenHour ?? 0) + (b.writtenHour ?? 0) > 0
    ? { writtenHour: (a.writtenHour ?? 0) + (b.writtenHour ?? 0) }
    : {}),
  output: a.output + b.output,
  reasoning: a.reasoning + b.reasoning,
})

/** One step with its price; `usd` undefined: it has none (see `billing.kind`) */
export interface PricedStep {
  usd?: number
  cost?: StepCost
  tokens: StepTokens | null
  exact: boolean
  billing: Billing
}

export function priceStep(usage: unknown, billing: Billing, exactUsd?: number): PricedStep {
  const tokens = stepTokens(usage)
  if (typeof exactUsd === 'number' && Number.isFinite(exactUsd) && billing.kind !== 'subscription')
    return { usd: exactUsd, tokens, exact: true, billing }
  if (billing.kind !== 'price' || !tokens) return { tokens, exact: false, billing }
  const cost = stepCost(tokens, billing.price, billing.factor)
  return { usd: cost.total, cost, tokens, exact: false, billing }
}

/** The cost of an answer with one more of its own steps */
export function withStep(sum: AnswerCost | undefined, step: PricedStep): AnswerCost {
  const s = sum ?? { usd: 0 }
  const tokens = step.tokens ? addTokens(s.tokens ?? NO_TOKENS, step.tokens) : s.tokens
  if (step.usd === undefined) {
    const none = step.billing.kind === 'price' ? 'unknown' : step.billing.kind
    // an answer with a price keeps it
    return { ...s, ...(tokens ? { tokens } : {}), ...(s.usd > 0 ? {} : { none }) }
  }
  const { none: _, ...priced } = s
  const first = s.usd === 0
  const c = step.cost
  return {
    ...priced,
    usd: s.usd + step.usd,
    ...(tokens ? { tokens } : {}),
    exact: step.exact && (first || s.exact === true) ? true : undefined,
    ...(c
      ? {
          fresh: (s.fresh ?? 0) + c.fresh,
          cached: (s.cached ?? 0) + c.cached,
          output: (s.output ?? 0) + c.output,
          uncached: (s.uncached ?? 0) + c.uncached,
        }
      : {}),
    ...(step.billing.kind === 'price'
      ? {
          price: { input: step.billing.price.input, output: step.billing.price.output },
          ...((step.billing.factor ?? 1) > 1 ? { peak: true } : {}),
        }
      : {}),
  }
}

export type Purpose =
  /** an answer in a chat */
  | 'answer'
  /** the agent, the expert, the second pass */
  | 'agent'
  /** an answer of a scheduled task or a reaction */
  | 'task'
  /** names, compaction, tags, text in pictures: what the app asks for by itself */
  | 'service'

export interface Sums {
  /** dollars by purpose */
  usd: Partial<Record<Purpose, number>>
  answers: number
  /** what the cache saved */
  saved: number
  /** answers and calls of no known price, answers cut short, pictures: all not in the sum */
  unknown: number
  cut: number
  pictures: number
}

export interface MonthSums extends Sums {
  models: Record<string, { usd: number; answers: number }>
}

export interface ChatSums extends Sums {
  /** the answers made before the chat was counted, worked out from their tokens */
  before?: { usd: number; answers: number }
}

export interface SpendingData {
  /** by "2027-01", in the user's time */
  months: Record<string, MonthSums>
  chats: Record<string, ChatSums>
}

export const emptySpending = (): SpendingData => ({ months: {}, chats: {} })
const noSums = (): Sums => ({ usd: {}, answers: 0, saved: 0, unknown: 0, cut: 0, pictures: 0 })

export const monthOf = (at: number) => {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export const sumUsd = (s: Pick<Sums, 'usd'>) => Object.values(s.usd).reduce((a, b) => a + (b ?? 0), 0)
export const chatUsd = (c: ChatSums) => sumUsd(c) + (c.before?.usd ?? 0)

export interface Spent {
  at: number
  sessionId?: string
  /** "provider/model" */
  model?: string
  purpose: Purpose
  usd?: number
  saved?: number
  /** this many more */
  answers?: number
  unknown?: number
  cut?: number
  pictures?: number
}

function add<T extends Sums>(s: T, e: Spent): T {
  return {
    ...s,
    usd: e.usd ? { ...s.usd, [e.purpose]: (s.usd[e.purpose] ?? 0) + e.usd } : s.usd,
    answers: s.answers + (e.answers ?? 0),
    saved: s.saved + (e.saved ?? 0),
    unknown: s.unknown + (e.unknown ?? 0),
    cut: s.cut + (e.cut ?? 0),
    pictures: s.pictures + (e.pictures ?? 0),
  }
}

/** `before` is asked once, when the chat is counted for the first time */
export function spend(data: SpendingData, e: Spent, before?: { usd: number; answers: number }): SpendingData {
  const key = monthOf(e.at)
  const month = add(data.months[key] ?? { ...noSums(), models: {} }, e)
  if (e.model && (e.usd || e.answers)) {
    const m = month.models[e.model] ?? { usd: 0, answers: 0 }
    month.models = {
      ...month.models,
      [e.model]: { usd: m.usd + (e.usd ?? 0), answers: m.answers + (e.answers ?? 0) },
    }
  }
  const chat = e.sessionId ? (data.chats[e.sessionId] ?? { ...noSums(), ...(before ? { before } : {}) }) : undefined
  return {
    months: { ...data.months, [key]: month },
    chats: chat && e.sessionId ? { ...data.chats, [e.sessionId]: add(chat, e) } : data.chats,
  }
}

/** "$0.0041", "$0.056", "$12.40": two figures that say something, whatever the size */
export function formatUsd(usd: number): string {
  if (usd <= 0) return '$0'
  if (usd < 0.0001) return '<$0.0001'
  if (usd >= 0.1) return `$${usd.toFixed(2)}`
  return `$${usd.toFixed(1 - Math.floor(Math.log10(usd)))}`
}
