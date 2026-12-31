import { withoutCitations } from '@shared/sources'
import type { CopilotDetail } from '@shared/types'
import { getMessageText } from '@shared/utils/message'
import platform from '@/platform'
import storage, { StorageKey } from '@/storage'
import { onReplyDone } from '@/stores/replyEvents'
import { makeCopilotCall } from '../copilot-call'
import { initMqttStatus } from '../core/mqtt-access'
import { createModelRun } from './model-run'

/**
 * The window's part of the reactions (see shared/reactions.ts): the main process holds the MQTT connection, the
 * scripts and the deliveries, and asks here for the model's answer when a reaction has a prompt.
 */

let started = false

export async function initReactions() {
  if (started || platform.type !== 'desktop') return
  const api = window.electronAPI
  if (!api?.onReactionsRunModel) return
  started = true
  initMqttStatus()
  const [chatStore, { submitNewUserMessage }, { initEmptyChatSession }] = await Promise.all([
    import('@/stores/chatStore'),
    import('@/stores/sessionActions'),
    import('@/stores/sessionHelpers'),
  ])
  const run = createModelRun({
    now: () => Date.now(),
    createChat: async (name) => (await chatStore.createSession({ ...initEmptyChatSession(), name })).id,
    prepareChat: async (sessionId) => {
      const [session, messages] = await Promise.all([
        chatStore.getSession(sessionId),
        chatStore.listMessages(sessionId),
      ])
      if (!session) return 'missing'
      return messages.some((m) => m.generating) ? 'busy' : 'ready'
    },
    getCopilot: async (id) => {
      const copilots = (await storage.getItem<CopilotDetail[]>(StorageKey.MyCopilots, [])) ?? []
      return copilots.find((c) => c.id === id)
    },
    makeCopilotCall: (copilot) => makeCopilotCall(copilot),
    submit: (sessionId, message) => submitNewUserMessage(sessionId, { newUserMsg: message, needGenerating: true }),
    onReplyDone,
    abort: async (sessionId) => {
      const session = await chatStore.getSession(sessionId)
      for (const m of session?.messages ?? []) m?.cancel?.()
    },
    answerText: (message) => withoutCitations(getMessageText(message, false, false), message).trim(),
    formatDate: (at) =>
      new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
  })
  api.onReactionsRunModel((req) => {
    void run(req).then((result) => api.invoke('reactions:model-done', req.runId, result))
  })
}
