/**
 * The tag #telegram (see shared/telegram-tag.ts): the chat gets `hasTelegram`, and an answer that was sent to Telegram
 * gets `sentToTelegram`. The text of a message is not touched. Never throws: a mark that could not be written must
 * not break what was being done.
 */
export async function markTelegram(sessionId: string, messageId?: string): Promise<void> {
  try {
    const { updateMessage, updateSession } = await import('@/stores/chatStore')
    await updateSession(sessionId, { hasTelegram: true })
    if (messageId) await updateMessage(sessionId, messageId, { sentToTelegram: true })
  } catch (err) {
    console.warn('could not mark the chat as sent to Telegram', err)
  }
}
