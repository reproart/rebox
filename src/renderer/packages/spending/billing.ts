import { isPeak } from '@shared/deepseek-pricing'
import type { ModelMetadata, ProviderModelRegistry } from '@shared/model-registry/types'
import { isUsingOAuth } from '@shared/oauth'
import { type AnswerCost, type Billing, priceStep, withStep, type ModelPrice } from '@shared/spending'
import { type Message, ModelProviderEnum, type Session } from '@shared/types'
import { isLocalHost } from '@shared/utils/network_utils'
import { getRegistrySync } from '@/packages/model-registry'
import platform from '@/platform'
import { settingsStore } from '@/stores/settingsStore'
import { shortModelName } from '@/utils/model-name'

/** A later build of the same model: "-20251101", "-2026-08-13", "-latest" */
const BUILD = /^[-@:.]?(\d{4,8}|\d{4}-\d\d-\d\d|latest)$/

/**
 * The model in the catalogue for its price. Stricter than for its abilities (findModelInRegistry): "x-mini" is not
 * "x", and its price is another one.
 */
export function findPriced(modelId: string, registry: ProviderModelRegistry | undefined): ModelMetadata | undefined {
  if (!registry) return undefined
  const id = modelId.toLowerCase()
  let best: ModelMetadata | undefined
  for (const [key, meta] of Object.entries(registry)) {
    const k = key.toLowerCase()
    if (k === id) return meta
    if (id.startsWith(k) && BUILD.test(id.slice(k.length)) && k.length > (best?.modelId.length ?? 0)) best = meta
  }
  return best
}

const ownServers = new Set<string>([ModelProviderEnum.Ollama, ModelProviderEnum.LMStudio])

/** The model runs on the user's own computer or network */
export function isOwnComputer(provider: string): boolean {
  const host = settingsStore.getState().providers?.[provider]?.apiHost
  return ownServers.has(provider) || (!!host && isLocalHost(host))
}

const cataloguePrice = (provider: string, modelId: string) => findPriced(modelId, getRegistrySync()[provider])?.price

/** The prices of a model by the million, also when the user pays otherwise (a subscription) */
export function listPrice(provider: string, modelId: string): ModelPrice | undefined {
  const own = settingsStore.getState().providers?.[provider]?.models?.find((m) => m.modelId === modelId)?.price
  return own ?? (isOwnComputer(provider) ? undefined : cataloguePrice(provider, modelId))
}

/** What a step of this model costs at this moment, or why there is no price */
export function billingFor(provider: string, modelId: string, at = Date.now()): Billing {
  const settings = settingsStore.getState()
  const set = settings.providers?.[provider]
  if (set && isUsingOAuth(set, platform.type)) return { kind: 'subscription' }
  const own = set?.models?.find((m) => m.modelId === modelId)?.price
  const price = own ?? cataloguePrice(provider, modelId)
  if (!own && isOwnComputer(provider)) return { kind: 'free' }
  if (!price) return { kind: 'unknown' }
  if (price.input === 0 && price.output === 0) return { kind: 'free' }
  // the catalogue has DeepSeek's price outside the peak hours; in them it is double (see shared/deepseek-pricing.ts)
  const factor = !own && provider === ModelProviderEnum.DeepSeek && isPeak(at) ? 2 : 1
  return { kind: 'price', price, factor }
}

/** The id of the model an answer names as "Provider (model)" */
function modelIdOf(msg: Message): string | undefined {
  const name = shortModelName(msg.model)
  const provider = msg.aiProvider ? settingsStore.getState().providers?.[msg.aiProvider] : undefined
  const mine = provider?.models?.find((m) => m.nickname === name || m.modelId === name)
  if (mine) return mine.modelId
  const registry = msg.aiProvider ? getRegistrySync()[msg.aiProvider] : undefined
  return Object.values(registry ?? {}).find((m) => m.modelId === name || m.name === name)?.modelId ?? name
}

/** What an answer cost: as it was written down, or, for one from before that, worked out from its tokens */
export function answerCost(msg: Message): (AnswerCost & { guessed?: boolean }) | undefined {
  if (msg.role !== 'assistant' || msg.generating) return undefined
  if (msg.cost) return msg.cost
  if (!msg.usage || !msg.aiProvider) return undefined
  const step = priceStep(msg.usage, billingFor(msg.aiProvider, modelIdOf(msg) ?? '', msg.timestamp))
  // the reason why there is none is that of today's settings: it is not said of an old answer
  return step.usd === undefined ? undefined : { ...withStep(undefined, step), guessed: true }
}

/** All the answers of a chat: its chapters, and the other versions of an answer, which were paid for as well */
export function answersOf(session: Session): Message[] {
  const forks = Object.values(session.messageForksHash ?? {}).flatMap((f) => f.lists.flatMap((l) => l.messages))
  const all = [...(session.threads ?? []).flatMap((t) => t.messages), ...session.messages, ...forks]
  const seen = new Set<string>()
  return all.filter((m) => {
    if (!m || m.role !== 'assistant' || seen.has(m.id)) return false
    seen.add(m.id)
    return true
  })
}

/** The cost of the answers a chat has: for one that was not counted while they were made */
export function savedCost(session: Session): { usd: number; answers: number } | undefined {
  const costs = answersOf(session).flatMap((m) => {
    const c = answerCost(m)
    return c ? [c.usd + (c.helpers ?? 0)] : []
  })
  const usd = costs.reduce((a, b) => a + b, 0)
  return usd > 0 ? { usd, answers: costs.filter((c) => c > 0).length } : undefined
}
