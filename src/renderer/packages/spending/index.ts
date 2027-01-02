import { type AnswerCost, type PricedStep, type Purpose, priceStep, withStep } from '@shared/spending'
import type { Session, SessionSettings } from '@shared/types'
import type { ModelDependencies } from '@shared/types/adapters'
import { billingFor, savedCost } from './billing'
import { record } from './store'

export { answerCost, billingFor, savedCost } from './billing'

/**
 * Who pays for what. A model is made with a meter (adapters/index.ts), a call may come with another one (the agent runs
 * on the chat's own model), and every step that ends is priced and added to the sums of its chat and month.
 */
export interface Meter {
  purpose: Purpose
  sessionId?: string
  /** the answer it works for */
  answer?: AnswerMeter
  /** a call whose price is not known is counted once, whatever its steps */
  unknownCounted?: boolean
}

interface ModelRef {
  provider?: string
  modelId?: string
}

/** Counts one answer: its own steps, and what the agent and the expert did for it */
export class AnswerMeter implements Meter {
  cost?: AnswerCost
  private helpers = 0
  private calls = 0

  constructor(
    readonly sessionId: string,
    private readonly model: ModelRef,
    private readonly session: Session,
    readonly purpose: Purpose = 'answer'
  ) {}

  get answer() {
    return this
  }

  /** the answers of the chat from before it was counted; this one has no cost yet */
  before = () => savedCost(this.session)

  own(step: PricedStep) {
    this.cost = withStep(this.cost, step)
  }
  helperCall() {
    this.calls++
  }
  helper(usd: number) {
    this.helpers += usd
  }

  /** `cut`: stopped or failed on the way, so that the last step is not in the sum */
  finish(cut = false): AnswerCost | undefined {
    const { provider, modelId } = this.model
    const priced = (this.cost?.usd ?? 0) > 0
    const lost = cut && billingFor(provider ?? '', modelId ?? '').kind === 'price'
    const cost: AnswerCost | undefined =
      this.cost || this.helpers > 0 || lost
        ? {
            ...(this.cost ?? { usd: 0 }),
            ...(this.helpers > 0 ? { helpers: this.helpers, helperCalls: this.calls } : {}),
            ...(lost ? { cut: true } : {}),
          }
        : undefined
    const unknown = !priced && this.cost?.none === 'unknown'
    if (priced || unknown || lost) {
      void record(
        {
          at: Date.now(),
          sessionId: this.sessionId,
          model: `${provider}/${modelId}`,
          purpose: this.purpose,
          ...(priced ? { answers: 1 } : {}),
          ...(unknown ? { unknown: 1 } : {}),
          ...(lost ? { cut: 1 } : {}),
        },
        this.before
      )
    }
    return cost
  }
}

/** For a call of the agent, the expert or the second pass: counted to the same chat and answer */
export function helperMeter(meter: Meter | undefined): Meter {
  meter?.answer?.helperCall()
  return { purpose: 'agent', sessionId: meter?.sessionId, answer: meter?.answer }
}

async function savedCostOf(sessionId: string) {
  const { getSession } = await import('@/stores/chatStore')
  const session = await getSession(sessionId)
  return session ? savedCost(session) : undefined
}

function onStep(ref: ModelRef, step: { usage?: unknown; providerMetadata?: unknown }, meter: Meter) {
  const { provider, modelId } = ref
  if (!provider || !modelId) return
  const at = Date.now()
  // OpenRouter names what it took for the request
  const named = (step.providerMetadata as { openrouter?: { usage?: { cost?: unknown } } } | undefined)?.openrouter
    ?.usage?.cost
  const priced = priceStep(step.usage, billingFor(provider, modelId, at), typeof named === 'number' ? named : undefined)
  const answer = meter.answer
  const own = !!answer && meter.purpose !== 'agent'
  if (own) answer.own(priced)
  else if (priced.usd) answer?.helper(priced.usd)
  const unknown = !own && priced.usd === undefined && priced.billing.kind === 'unknown' && !meter.unknownCounted
  if (unknown) meter.unknownCounted = true
  if (!priced.usd && !unknown) return
  const { sessionId } = meter
  void record(
    {
      at,
      sessionId,
      model: `${provider}/${modelId}`,
      purpose: meter.purpose,
      usd: priced.usd,
      saved: priced.cost ? priced.cost.uncached - priced.cost.total : undefined,
      ...(unknown ? { unknown: 1 } : {}),
    },
    answer ? answer.before : sessionId ? () => savedCostOf(sessionId) : undefined
  )
}

/** The dependencies of one model, with its steps counted */
export function metered(
  dependencies: ModelDependencies,
  ref: Pick<SessionSettings, 'provider' | 'modelId'>,
  meter: Meter = { purpose: 'service' }
): ModelDependencies {
  return {
    ...dependencies,
    onStep: (step, given) => {
      try {
        onStep({ provider: ref.provider, modelId: ref.modelId }, step, (given as Meter | undefined) ?? meter)
      } catch (err) {
        // counting must never stop an answer
        console.warn('could not count a step', err)
      }
    },
  }
}

/** Pictures have no price that is known for sure (the catalogue has that of text): they are counted, not summed */
export function recordPictures(ref: { provider: string; modelId: string }, pictures: number, sessionId?: string) {
  // what a subscription covers costs nothing more
  if (pictures <= 0 || ['free', 'subscription'].includes(billingFor(ref.provider, ref.modelId).kind)) return
  void record(
    { at: Date.now(), sessionId, purpose: 'answer', pictures },
    sessionId ? () => savedCostOf(sessionId) : undefined
  )
}
