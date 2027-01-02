import { createMessage } from '@shared/types'
import { getMessageText } from '@shared/utils/message'
import { onReplyDone } from '@/stores/replyEvents'

export type TestResult = { ok: true; text: string; chatId: string } | { ok: false; error: string; chatId?: string }

/**
 * "Send a test message" of the welcome setup: a short question through the whole path (the model, the key, the network) in
 * a chat of its own, so a problem shows here with its reason and not in the first real chat.
 */
export async function sendTestMessage(timeoutMs = 60_000): Promise<TestResult> {
  const [chatStore, { submitNewUserMessage }, { initEmptyChatSession }] = await Promise.all([
    import('@/stores/chatStore'),
    import('@/stores/sessionActions'),
    import('@/stores/sessionHelpers'),
  ])
  let chatId: string | undefined
  try {
    const session = await chatStore.createSession({ ...initEmptyChatSession(), name: 'Rebox setup check' })
    chatId = session.id
    const chat = session.id
    const message = createMessage('user', 'Say hello in one short sentence.')
    const reply = new Promise<'timeout' | Parameters<Parameters<typeof onReplyDone>[0]>[0]>((resolve) => {
      const stop = onReplyDone((r) => {
        if (r.sessionId !== chat) return
        stop()
        clearTimeout(timer)
        resolve(r)
      })
      const timer = setTimeout(() => {
        stop()
        resolve('timeout')
      }, timeoutMs)
    })
    void submitNewUserMessage(chat, { newUserMsg: message, needGenerating: true }).catch(() => undefined)
    const outcome = await reply
    if (outcome === 'timeout')
      return { ok: false, error: 'No answer in a minute: check the network and the access to the model.', chatId }
    if (outcome.status !== 'done' || outcome.message.error || outcome.message.errorCode) {
      return { ok: false, error: outcome.message.error || 'The model did not answer.', chatId }
    }
    return { ok: true, text: getMessageText(outcome.message, false, false).trim(), chatId }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), ...(chatId ? { chatId } : {}) }
  }
}
