import type { Session } from '@shared/types'
import { getMessageText } from '@shared/utils/message'
import {
  artifactSessionCN,
  artifactSessionEN,
  defaultSessionsForCN,
  defaultSessionsForEN,
  imageCreatorSessionForCN,
  imageCreatorSessionForEN,
  mermaidSessionCN,
  mermaidSessionEN,
} from '@/packages/initial_data'

/** Example chats that older versions seeded on first run or added via migrations. */
export const DEMO_SESSION_TEMPLATES: Session[] = [
  ...defaultSessionsForEN,
  ...defaultSessionsForCN,
  artifactSessionEN,
  artifactSessionCN,
  mermaidSessionEN,
  mermaidSessionCN,
  imageCreatorSessionForEN,
  imageCreatorSessionForCN,
]

function messageFingerprint(session: Session): string[] {
  return session.messages.map((m) => `${m.id}|${m.role}|${getMessageText(m)}`)
}

/** True when the session still has exactly the template's messages and no threads (the user never used it). */
export function isUntouchedDemoSession(session: Session, template: Session): boolean {
  if (session.id !== template.id) return false
  if (session.threads && session.threads.length > 0) return false
  const a = messageFingerprint(session)
  const b = messageFingerprint(template)
  return a.length === b.length && a.every((value, i) => value === b[i])
}

/** Ids of demo sessions that can be removed without losing anything the user wrote. */
export function findUntouchedDemoSessionIds(sessions: (Session | null | undefined)[]): string[] {
  const templates = new Map<string, Session[]>()
  for (const template of DEMO_SESSION_TEMPLATES) {
    templates.set(template.id, [...(templates.get(template.id) ?? []), template])
  }
  const ids: string[] = []
  for (const session of sessions) {
    if (!session) continue
    // EN and CN templates may share an id (image creator), so match against any of them
    if (templates.get(session.id)?.some((template) => isUntouchedDemoSession(session, template))) {
      ids.push(session.id)
    }
  }
  return ids
}
