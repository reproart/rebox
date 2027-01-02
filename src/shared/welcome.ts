/**
 * The welcome setup (the first start after an install): what keys and choices it puts into the settings, and which
 * models it offers. Pure, so it is tested without the window. The rule everywhere: a choice that the user already made
 * is never replaced, and what was set is listed at the end so that it can be changed.
 */

export const DEEPSEEK_PROVIDER = 'deepseek'
export const OPENROUTER_PROVIDER = 'openrouter'
/** The model that DeepSeek recommends for everyday use (api-docs.deepseek.com, "Models & Pricing") */
export const DEEPSEEK_DEFAULT_MODEL = 'deepseek-flash'
export const CHATGPT_PROVIDER = 'openai'
/** Of the models behind a ChatGPT account, the one that the free plan has too (learn.chatgpt.com/docs/models) */
export const CHATGPT_DEFAULT_MODEL = 'gpt-6-luna'
/** What the web search settings hold until the user chooses another */
export const FACTORY_SEARCH_PROVIDER = 'bing'

export interface WelcomeSettingsView {
  providers?: Record<string, { apiKey?: string } | undefined>
  defaultChatModel?: { provider: string; model: string }
  threadNamingModel?: { provider: string; model: string }
  newChatsWebSearch?: boolean
  extension?: { webSearch?: { provider?: string } }
}

export interface WelcomePatch {
  /** the API key of a provider */
  apiKey?: { provider: string; key: string }
  defaultChatModel?: { provider: string; model: string }
  threadNamingModel?: { provider: string; model: string }
  webSearchProvider?: string
  newChatsWebSearch?: boolean
  /** what was set, in words for the last screen (message keys; the window translates them) */
  applied: WelcomeApplied[]
}

export type WelcomeApplied =
  | { kind: 'key'; provider: string }
  | { kind: 'sign-in'; provider: string }
  | { kind: 'default-model'; provider: string; model: string }
  | { kind: 'title-model'; provider: string; model: string }
  | { kind: 'web-search'; provider: string }
  | { kind: 'new-chat-search' }

/**
 * A DeepSeek key was entered: it becomes the key of the provider; the fast model becomes the default and the model that
 * names chats, and DeepSeek search the web search, each only where the user has not chosen anything yet. A web search
 * that is set is then on in new chats too.
 */
export function deepseekKeyPatch(current: WelcomeSettingsView, key: string): WelcomePatch {
  const patch: WelcomePatch = {
    apiKey: { provider: DEEPSEEK_PROVIDER, key },
    applied: [{ kind: 'key', provider: DEEPSEEK_PROVIDER }],
  }
  if (!current.defaultChatModel) {
    patch.defaultChatModel = { provider: DEEPSEEK_PROVIDER, model: DEEPSEEK_DEFAULT_MODEL }
    patch.applied.push({ kind: 'default-model', provider: DEEPSEEK_PROVIDER, model: DEEPSEEK_DEFAULT_MODEL })
  }
  if (!current.threadNamingModel) {
    patch.threadNamingModel = { provider: DEEPSEEK_PROVIDER, model: DEEPSEEK_DEFAULT_MODEL }
    patch.applied.push({ kind: 'title-model', provider: DEEPSEEK_PROVIDER, model: DEEPSEEK_DEFAULT_MODEL })
  }
  const searchProvider = current.extension?.webSearch?.provider
  if (!searchProvider || searchProvider === FACTORY_SEARCH_PROVIDER) {
    patch.webSearchProvider = DEEPSEEK_PROVIDER
    patch.applied.push({ kind: 'web-search', provider: DEEPSEEK_PROVIDER })
    if (current.newChatsWebSearch === undefined) {
      patch.newChatsWebSearch = true
      patch.applied.push({ kind: 'new-chat-search' })
    }
  }
  return patch
}

/**
 * The user signed in with ChatGPT: a model that every plan has becomes the default and the model that names chats, each
 * only where nothing is chosen yet. So the app works at once, without a key.
 */
export function chatgptSignInPatch(current: WelcomeSettingsView): WelcomePatch {
  const model = { provider: CHATGPT_PROVIDER, model: CHATGPT_DEFAULT_MODEL }
  const patch: WelcomePatch = { applied: [{ kind: 'sign-in', provider: CHATGPT_PROVIDER }] }
  if (!current.defaultChatModel) {
    patch.defaultChatModel = model
    patch.applied.push({ kind: 'default-model', ...model })
  }
  if (!current.threadNamingModel) {
    patch.threadNamingModel = model
    patch.applied.push({ kind: 'title-model', ...model })
  }
  return patch
}

/** An OpenRouter key was entered: it becomes the key of the provider; the model is chosen on the next screen */
export function openrouterKeyPatch(): WelcomePatch {
  return { applied: [{ kind: 'key', provider: OPENROUTER_PROVIDER }] }
}

// ---------------------------------------------------------------- the models of OpenRouter

export interface OpenRouterModel {
  id: string
  name?: string
  created?: number
  context_length?: number
  pricing?: { prompt?: string; completion?: string }
  architecture?: { input_modalities?: string[]; output_modalities?: string[] }
  supported_parameters?: string[]
}

export interface ModelChoice {
  id: string
  name: string
  vendor: string
  contextLength?: number
  /** US dollars per million tokens, as numbers; undefined when the price is not given */
  inputPerMillion?: number
  outputPerMillion?: number
}

/** The vendors whose newest models are offered, in this order */
export const OPENROUTER_VENDORS = [
  'anthropic',
  'openai',
  'google',
  'deepseek',
  'x-ai',
  'qwen',
  'moonshotai',
  'z-ai',
  'mistralai',
]

const perMillion = (price: string | undefined) => {
  const n = Number(price)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e6 * 1000) / 1000 : undefined
}

/** A model that can answer in a chat with tools: text in and out, tool calls, a name without a variant suffix */
export function isChatModel(m: OpenRouterModel): boolean {
  if (m.id.includes(':')) return false
  const out = m.architecture?.output_modalities
  if (out && (out.length !== 1 || out[0] !== 'text')) return false
  return (m.supported_parameters ?? []).includes('tools')
}

export function toChoice(m: OpenRouterModel): ModelChoice {
  return {
    id: m.id,
    name: (m.name ?? m.id).replace(/^[^:]+:\s*/, ''),
    vendor: m.id.split('/')[0],
    ...(m.context_length ? { contextLength: m.context_length } : {}),
    ...(perMillion(m.pricing?.prompt) !== undefined ? { inputPerMillion: perMillion(m.pricing?.prompt) } : {}),
    ...(perMillion(m.pricing?.completion) !== undefined ? { outputPerMillion: perMillion(m.pricing?.completion) } : {}),
  }
}

/**
 * The newest models of the well-known vendors (two each at most), from the live list of OpenRouter, so the offer is not
 * out of date the day after a release; and every chat model of the list for the search box.
 */
export function openrouterChoices(
  models: OpenRouterModel[],
  perVendor = 2
): { suggested: ModelChoice[]; all: ModelChoice[] } {
  const chat = models.filter(isChatModel)
  const suggested: ModelChoice[] = []
  for (const vendor of OPENROUTER_VENDORS) {
    const own = chat.filter((m) => m.id.startsWith(`${vendor}/`)).sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
    suggested.push(...own.slice(0, perVendor).map(toChoice))
  }
  const all = chat.map(toChoice).sort((a, b) => a.id.localeCompare(b.id))
  return { suggested, all }
}

/** "$0.15 / $0.60 per 1M tokens": what a choice costs, short */
export function priceLabel(c: ModelChoice): string {
  if (c.inputPerMillion === undefined || c.outputPerMillion === undefined) return ''
  const fmt = (n: number) => (n === 0 ? '0' : n < 0.01 ? n.toPrecision(1) : String(Math.round(n * 100) / 100))
  return `$${fmt(c.inputPerMillion)} / $${fmt(c.outputPerMillion)}`
}

/** The language of speech recognition that goes with the language of the interface ('' = detect it) */
export function speechLanguageFor(uiLanguage: string, supported: string[]): string {
  const code = uiLanguage.toLowerCase().split('-')[0]
  return supported.includes(code) ? code : ''
}
