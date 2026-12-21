import platform from '@/platform'
import { onReplyDone } from '@/stores/replyEvents'
import { createTelegramBridge } from './bridge'
import { markTelegram } from './mark'

let started = false

/** Starts the Telegram bridge on desktop; safe to call more than once */
export async function initTelegramBridge() {
  if (started || platform.type !== 'desktop') return
  const api = window.electronAPI
  if (!api?.onTelegramIncoming) return
  started = true
  const [{ getSession, listMessages }, { submitNewUserMessage }] = await Promise.all([
    import('@/stores/chatStore'),
    import('@/stores/sessionActions'),
  ])
  const bridge = createTelegramBridge({
    onIncoming: (cb) => api.onTelegramIncoming(cb),
    onStatus: (cb) => api.onTelegramStatus(cb),
    onReplyDone,
    invoke: (channel, ...args) => api.invoke(channel, ...args),
    sessionExists: async (id) => !!(await getSession(id)),
    isGenerating: async (id) => (await listMessages(id)).some((m) => m.generating),
    submit: (sessionId, message) => submitNewUserMessage(sessionId, { newUserMsg: message, needGenerating: true }),
    mark: markTelegram,
  })
  await bridge.start()
}
