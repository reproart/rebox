import * as chatStore from '@/stores/chatStore'
import { initSettingsStore, settingsStore } from '@/stores/settingsStore'
import { DEMO_SESSION_TEMPLATES, findUntouchedDemoSessionIds } from '@/utils/demo-sessions'

/**
 * One-time cleanup: remove example chats seeded by earlier versions, but only those the
 * user never wrote in. Runs once per profile (settings.demoSessionsCleaned).
 */
async function removeUntouchedDemoSessions() {
  const settings = await initSettingsStore()
  if (settings.demoSessionsCleaned) return

  const candidateIds = [...new Set(DEMO_SESSION_TEMPLATES.map((s) => s.id))]
  const sessions = await Promise.all(candidateIds.map((id) => chatStore.getSession(id).catch(() => null)))
  const ids = findUntouchedDemoSessionIds(sessions)
  if (ids.length > 0) {
    await chatStore.deleteSessions(ids)
  }
  settingsStore.getState().setSettings({ demoSessionsCleaned: true })
  console.info(`demo cleanup: removed ${ids.length} untouched example chats`)
}

removeUntouchedDemoSessions().catch((err) => console.error('demo cleanup error', err))
