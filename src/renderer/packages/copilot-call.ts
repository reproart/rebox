import { cleanSkills } from '@shared/skills'
import type { CopilotDetail, Message, SessionSettings } from '@shared/types'
import type { SessionZimBook } from '@shared/zim'
import { cleanProfile, profileSessionSettings, usableProfile } from './copilot-profile'

/**
 * A copilot called for one message: the user types `/` and picks it, and the answer to that message is given the
 * copilot's way (its prompt, and its model, tools and the like if it has a profile), then the chat goes on as it
 * was. The message keeps a snapshot of the copilot, so regenerating the answer gives the same result after the
 * copilot has been edited or deleted, and no other message of the chat is touched.
 */

export type CopilotCall = NonNullable<Message['copilotCall']>

const MAX_SUGGESTIONS = 8

/** The text after `/` when the input is only that (a name being typed); null otherwise, so paths and prose do not trigger it */
export function slashQuery(input: string): string | null {
  const m = /^\/([^\s/]*)$/.exec(input)
  return m ? m[1] : null
}

/** The copilots that fit what was typed: names that start with it first, then those that contain it */
export function filterCopilots(copilots: CopilotDetail[], query: string): CopilotDetail[] {
  const q = query.trim().toLowerCase()
  const named = copilots.filter((c) => c.name?.trim())
  if (!q) return named.slice(0, MAX_SUGGESTIONS)
  const lower = (c: CopilotDetail) => c.name.toLowerCase()
  const starts = named.filter((c) => lower(c).startsWith(q))
  const contains = named.filter((c) => !lower(c).startsWith(q) && lower(c).includes(q))
  return [...starts, ...contains].slice(0, MAX_SUGGESTIONS)
}

/** The snapshot kept on the message: the prompt and the part of the profile that exists here */
export function makeCopilotCall(
  copilot: CopilotDetail,
  available: { knowledgeBases?: { id: number; name: string }[]; zimBookIds?: string[] } = {}
): CopilotCall {
  const profile = copilot.profile ? cleanProfile(usableProfile(copilot.profile, available) ?? {}) : undefined
  const skills = cleanSkills(copilot.skills)
  return {
    id: copilot.id,
    name: copilot.name,
    prompt: copilot.prompt.trim(),
    ...(profile ? { profile } : {}),
    ...(skills.length > 0 ? { skills } : {}),
  }
}

/** How the model is told to answer this message (goes into the request's per-message block) */
export function copilotAnswerNote(call: CopilotCall): string {
  return `Answer this message as the copilot "${call.name}": follow its instructions below, together with the chat's own. They apply to this message only.\n\n${call.prompt}`
}

/** The session's settings with the copilot's model, thinking level and the like put over them for this answer */
export function settingsForCall<S extends SessionSettings>(settings: S, call: CopilotCall | undefined): S {
  if (!call?.profile) return settings
  return { ...settings, ...profileSessionSettings(call.profile) }
}

/** Web search, knowledge bases and library books for this answer: the copilot's where it sets them, else the chat's */
export function resourcesForCall(
  call: CopilotCall | undefined,
  chat: {
    webBrowsing: boolean
    knowledgeBases?: { id: number; name: string }[]
    zimBooks?: SessionZimBook[]
  }
) {
  const p = call?.profile
  return {
    webBrowsing: p?.webBrowsing ?? chat.webBrowsing,
    knowledgeBases: p?.knowledgeBases?.length ? p.knowledgeBases : chat.knowledgeBases,
    zimBooks: p?.zimBooks?.length ? p.zimBooks : chat.zimBooks,
  }
}
