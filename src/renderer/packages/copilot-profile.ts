import type { CopilotProfile, SessionSettings } from '@shared/types'

/**
 * A copilot's profile (see CopilotProfile) when a chat is started from it. The part that belongs to the
 * session's own settings (model, thinking level, temperature, memory, tool servers) is merged into them; the
 * rest (web search, knowledge bases, library books) is what the new-chat screen carries to the new chat.
 */

type Managed = 'provider' | 'modelId' | 'thinkingLevel' | 'temperature' | 'chatMemory' | 'mcpServers'
const MANAGED: Managed[] = ['provider', 'modelId', 'thinkingLevel', 'temperature', 'chatMemory', 'mcpServers']

/** The session settings a profile sets (only those it has) */
export function profileSessionSettings(profile: CopilotProfile | undefined): Partial<SessionSettings> {
  const out: Partial<SessionSettings> = {}
  if (!profile) return out
  // a model is a pair: half of one means nothing
  if (profile.provider && profile.modelId) {
    out.provider = profile.provider
    out.modelId = profile.modelId
  }
  if (profile.thinkingLevel !== undefined) out.thinkingLevel = profile.thinkingLevel
  if (profile.temperature !== undefined) out.temperature = profile.temperature
  if (profile.chatMemory !== undefined) out.chatMemory = profile.chatMemory
  if (profile.mcpServers !== undefined) out.mcpServers = profile.mcpServers
  return out
}

/**
 * The settings of the new chat when another copilot is chosen: what the earlier copilot's profile had set is taken
 * back (the model that was chosen before stays chosen only when neither profile touches it), then the new
 * profile's values are applied.
 */
export function applyProfileToSettings(
  current: SessionSettings | undefined,
  next: CopilotProfile | undefined,
  previous?: CopilotProfile | undefined
): SessionSettings | undefined {
  const settings: SessionSettings = { ...(current ?? {}) }
  const before = profileSessionSettings(previous)
  for (const key of MANAGED) if (key in before) delete settings[key]
  Object.assign(settings, profileSessionSettings(next))
  return Object.keys(settings).length > 0 ? settings : undefined
}

/** A profile without its empty fields, or undefined when nothing is left (so a copilot stores nothing for "as usual") */
export function cleanProfile(profile: CopilotProfile): CopilotProfile | undefined {
  const out: CopilotProfile = {}
  if (profile.provider && profile.modelId) {
    out.provider = profile.provider
    out.modelId = profile.modelId
  }
  if (profile.thinkingLevel !== undefined) out.thinkingLevel = profile.thinkingLevel
  if (typeof profile.temperature === 'number' && Number.isFinite(profile.temperature)) {
    out.temperature = Math.min(2, Math.max(0, profile.temperature))
  }
  if (profile.webBrowsing !== undefined) out.webBrowsing = profile.webBrowsing
  if (profile.knowledgeBases?.length) out.knowledgeBases = profile.knowledgeBases
  if (profile.zimBooks?.length) out.zimBooks = profile.zimBooks
  if (profile.chatMemory !== undefined) out.chatMemory = profile.chatMemory
  if (profile.mcpServers !== undefined) out.mcpServers = profile.mcpServers
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * What of the profile is usable here. A knowledge base is found by its name (and id): a copilot may come from
 * another machine, where the same number is another base, so a base with the same number but another name is not
 * taken. Bases and library books that are not here are left out.
 */
export function usableProfile(
  profile: CopilotProfile | undefined,
  available: { knowledgeBases?: { id: number; name: string }[]; zimBookIds?: string[] }
): CopilotProfile | undefined {
  if (!profile) return undefined
  const out: CopilotProfile = { ...profile }
  if (profile.knowledgeBases && available.knowledgeBases) {
    const here = available.knowledgeBases
    out.knowledgeBases = profile.knowledgeBases.flatMap((kb) => {
      const found = here.find((h) => h.id === kb.id && h.name === kb.name) ?? here.find((h) => h.name === kb.name)
      return found ? [{ id: found.id, name: found.name }] : []
    })
  }
  if (profile.zimBooks && available.zimBookIds) {
    const ids = new Set(available.zimBookIds)
    out.zimBooks = profile.zimBooks.filter((b) => ids.has(b.id))
  }
  return out
}

/**
 * A profile in words, for the copilot's card: what a chat started from it will be set up with. `t` translates the
 * labels; the model is named by `modelName` (the caller knows the providers).
 */
export function describeProfile(
  profile: CopilotProfile | undefined,
  t: (key: string) => string,
  modelName?: string
): string[] {
  if (!profile) return []
  const out: string[] = []
  if (profile.provider && profile.modelId) out.push(`${t('Model')}: ${modelName ?? profile.modelId}`)
  if (profile.thinkingLevel !== undefined) out.push(`${t('Thinking level')}: ${profile.thinkingLevel}`)
  if (profile.temperature !== undefined) out.push(`${t('Temperature')}: ${profile.temperature}`)
  if (profile.webBrowsing !== undefined) out.push(`${t('Web search')}: ${profile.webBrowsing ? t('On') : t('Off')}`)
  if (profile.knowledgeBases?.length) {
    out.push(`${t('Knowledge Base')}: ${profile.knowledgeBases.map((kb) => kb.name).join(', ')}`)
  }
  if (profile.zimBooks?.length)
    out.push(`${t('Offline libraries')}: ${profile.zimBooks.map((b) => b.title).join(', ')}`)
  if (profile.chatMemory !== undefined) {
    const label = { off: t('Off'), chat: t('This chat'), all: t('All chats') }[profile.chatMemory]
    out.push(`${t('Memory of earlier conversations')}: ${label}`)
  }
  if (profile.mcpServers !== undefined) {
    out.push(
      profile.mcpServers.length === 0
        ? t('No tool servers in chats of this copilot')
        : `${t('Tool servers (MCP)')}: ${profile.mcpServers.join(', ')}`
    )
  }
  return out
}
