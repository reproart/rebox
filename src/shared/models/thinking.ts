import type { JSONValue } from '@ai-sdk/provider'
import {
  type GoogleThinkingLevel,
  getGoogleThinkingMode,
  getSupportedGoogleThinkingLevels,
} from '../utils/google-thinking'

/**
 * One reasoning ("thinking") control for every provider: auto (send nothing, the model decides),
 * off, low, medium, high — translated here into each API's own parameters. Provider-specific
 * fine-tuning (Claude budget, Gemini level…) stays in the session settings and is overridden
 * only when a level other than auto is chosen.
 */
export const THINKING_LEVELS = ['auto', 'off', 'low', 'medium', 'high', 'max'] as const
export type ThinkingLevel = (typeof THINKING_LEVELS)[number]
/** The levels every API has; `max` exists only where the provider offers it (see thinkingLevelsFor) */
type BasicLevel = 'off' | 'low' | 'medium' | 'high'

/**
 * The levels the menu offers for a provider. DeepSeek's own scale is none / low / high / max (its API turns
 * minimal into low, and medium / xhigh into high), so "medium" is not offered there; every other provider has
 * the usual four, and a `max` kept from another provider counts as `high` there.
 */
export function thinkingLevelsFor(providerId: string | undefined): readonly ThinkingLevel[] {
  return providerId === 'deepseek' ? ['auto', 'off', 'low', 'high', 'max'] : ['auto', 'off', 'low', 'medium', 'high']
}

/** What the API will really do for a stored level on this provider: DeepSeek reads medium as high, others have no max */
export function effectiveThinkingLevel(level: ThinkingLevel, providerId: string | undefined): ThinkingLevel {
  if (providerId === 'deepseek') return level === 'medium' ? 'high' : level
  return level === 'max' ? 'high' : level
}

/** DeepSeek's reasoning_effort for a level (the server's own default is high) */
export function deepseekEffort(level: Exclude<ThinkingLevel, 'auto' | 'off'>): 'low' | 'high' | 'max' {
  return level === 'low' ? 'low' : level === 'max' ? 'max' : 'high'
}

/** Token budgets for APIs that take a budget instead of a level (Claude, Gemini 2.5) */
export const THINKING_BUDGETS = { low: 2048, medium: 8192, high: 24576 } as const

/** How a provider's API expresses reasoning */
export type ThinkingFamily =
  | { kind: 'openai' }
  | { kind: 'anthropic' }
  | { kind: 'google'; modelId: string }
  | { kind: 'openrouter' }
  | { kind: 'deepseek' }
  /** OpenAI-compatible servers; `key` is the AI SDK provider name whose options go into the request body */
  | { kind: 'openai-compatible'; key: string; templateKwargs: boolean }

type ProviderOptions = Record<string, Record<string, JSONValue>>

function googleLevel(modelId: string, level: BasicLevel): GoogleThinkingLevel | undefined {
  const supported = getSupportedGoogleThinkingLevels(modelId)
  if (supported.length === 0) return undefined
  if (level === 'off') return supported[0]
  if (supported.includes(level)) return level
  // the nearest supported level above, else the highest
  const order: GoogleThinkingLevel[] = ['minimal', 'low', 'medium', 'high']
  return supported.find((l) => order.indexOf(l) >= order.indexOf(level)) ?? supported.at(-1)
}

/** Provider options for a level; undefined for auto (nothing is sent) */
export function thinkingProviderOptions(
  level: ThinkingLevel | undefined,
  family: ThinkingFamily
): ProviderOptions | undefined {
  if (!level || level === 'auto') return undefined
  const on = level !== 'off'
  if (family.kind === 'deepseek') {
    return {
      deepseek: {
        thinking: { type: on ? 'enabled' : 'disabled' },
        // the AI SDK's DeepSeek provider has no such option: the model class puts it into the request (see deepseek.ts)
        ...(on ? { reasoningEffort: deepseekEffort(level as Exclude<ThinkingLevel, 'auto' | 'off'>) } : {}),
      },
    }
  }
  // `max` is DeepSeek's alone: for every other API it is the highest level they have
  return thinkingProviderOptionsBasic(level === 'max' ? 'high' : level, family)
}

function thinkingProviderOptionsBasic(level: BasicLevel, family: ThinkingFamily): ProviderOptions | undefined {
  const on = level !== 'off'
  switch (family.kind) {
    case 'openai':
      // OpenAI reasoning models always reason: "off" is the lowest effort every one of them accepts
      return { openai: { reasoningEffort: on ? level : 'low' } }
    case 'anthropic':
      return {
        anthropic: { thinking: on ? { type: 'enabled', budgetTokens: THINKING_BUDGETS[level] } : { type: 'disabled' } },
      }
    case 'google': {
      const mode = getGoogleThinkingMode(family.modelId)
      if (mode === 'level') {
        const thinkingLevel = googleLevel(family.modelId, level)
        return thinkingLevel ? { google: { thinkingConfig: { thinkingLevel, includeThoughts: on } } } : undefined
      }
      if (mode === 'budget') {
        return { google: { thinkingConfig: { thinkingBudget: on ? THINKING_BUDGETS[level] : 0, includeThoughts: on } } }
      }
      return undefined
    }
    case 'openrouter':
      // OpenRouter translates its unified `reasoning` into each upstream model's format
      return { openrouter: { reasoning: on ? { effort: level } : { enabled: false } } }
    case 'deepseek':
      return undefined // handled by thinkingProviderOptions
    case 'openai-compatible': {
      const options: Record<string, JSONValue> = {}
      if (on) options.reasoningEffort = level
      // Qwen3, GLM, DeepSeek V3.1+ chat templates (vLLM, SGLang, llama.cpp) switch thinking with this
      if (family.templateKwargs) options.chat_template_kwargs = { enable_thinking: on }
      return Object.keys(options).length ? { [family.key]: options } : undefined
    }
  }
}

/** Merges provider options one level deep (per provider key) */
export function mergeProviderOptions(base: ProviderOptions | undefined, extra: ProviderOptions | undefined) {
  if (!extra) return base
  const out: ProviderOptions = { ...(base ?? {}) }
  for (const [key, value] of Object.entries(extra)) out[key] = { ...(out[key] ?? {}), ...value }
  return out
}

/**
 * A server that refuses chat_template_kwargs: vLLM with a Mistral tokenizer answers 400 "chat_template is not
 * supported for Mistral tokenizers. (parameter=chat_template)". True when the error says so.
 */
export function templateKwargsRejected(errorText: string): boolean {
  return (
    /chat[_ ]template/i.test(errorText) && /not supported|unsupported|not allowed|not permitted|extra/i.test(errorText)
  )
}

/**
 * Copy of providerOptions without chat_template_kwargs. Where they asked for thinking off and no effort is set,
 * the lowest common effort (`low`) goes instead: such a server switches reasoning by reasoning_effort alone (Mistral
 * takes low / high / max; "off" does not exist there). Unchanged (the same object) when there were none.
 */
export function withoutTemplateKwargs(providerOptions: ProviderOptions): ProviderOptions {
  let changed = false
  const out: ProviderOptions = {}
  for (const [key, value] of Object.entries(providerOptions)) {
    const kwargs = value.chat_template_kwargs
    if (kwargs === undefined) {
      out[key] = value
      continue
    }
    changed = true
    const { chat_template_kwargs: _drop, ...rest } = value
    const off =
      typeof kwargs === 'object' && kwargs !== null && (kwargs as Record<string, JSONValue>).enable_thinking === false
    out[key] = off && rest.reasoningEffort === undefined ? { ...rest, reasoningEffort: 'low' } : rest
  }
  return changed ? out : providerOptions
}

const EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'] as const

/**
 * A server that rejects a reasoning_effort value usually names the ones it accepts ("Unexpected
 * reasoning effort high. Supported types are xhigh (default), medium, and low."). Returns the
 * accepted value nearest to the requested one (preferring the stronger side), null to retry without
 * the parameter, or undefined when the error is not about reasoning effort.
 */
export function effortAfterRejection(errorText: string, requested: string): string | null | undefined {
  if (!/reasoning[ _-]?effort/i.test(errorText)) return undefined
  const listed = errorText.slice(errorText.search(/support|allow|valid|expected|one of/i) + 1 || 0)
  const accepted = [...new Set(listed.toLowerCase().match(/\b(none|minimal|low|medium|high|xhigh)\b/g) ?? [])].filter(
    (v) => v !== requested
  )
  if (accepted.length === 0) return null
  const want = EFFORT_ORDER.indexOf(requested as (typeof EFFORT_ORDER)[number])
  const rank = (v: string) => EFFORT_ORDER.indexOf(v as (typeof EFFORT_ORDER)[number])
  // the nearest accepted level; on a tie the stronger one ("high" → "xhigh" rather than "medium")
  return accepted.sort((a, b) => Math.abs(rank(a) - want) - Math.abs(rank(b) - want) || rank(b) - rank(a))[0]
}
