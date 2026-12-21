import type { Message } from './types'

/**
 * The tag #telegram is not written in the text of a message: it is a mark in the message's data, so the model never
 * reads it and the text stays as it was. It stands on what went to the linked Telegram account or came from it:
 *  - a message that came from Telegram (`telegram`);
 *  - an answer that was sent there (`sentToTelegram`: the answer to a message from Telegram, a mirrored answer, a
 *    scheduled task's result);
 *  - the answer that follows a message from Telegram (older chats have no mark on the answers).
 */
export const TELEGRAM_TAG = 'telegram'

export function isTelegramMessage(message: Message, previous?: Message): boolean {
  if (message.telegram || message.sentToTelegram) return true
  return message.role === 'assistant' && !!previous?.telegram
}

/** Whether a chat holds a message with the tag (its chapters too) */
export function chatHasTelegram(chat: { messages?: Message[]; threads?: { messages?: Message[] }[] }): boolean {
  const lists = [chat.messages ?? [], ...(chat.threads ?? []).map((t) => t.messages ?? [])]
  return lists.some((messages) => messages.some((m, i) => isTelegramMessage(m, messages[i - 1])))
}

/** `#telegram` in a search: the tag taken out, and the words that are left. A tag stands at the start of a word. */
export function parseTelegramTag(search: string): { text: string; telegram: boolean } {
  const re = new RegExp(`(^|\\s)#${TELEGRAM_TAG}(?=\\s|$)`, 'gi')
  const telegram = re.test(search)
  return { text: telegram ? search.replace(re, ' ').replace(/\s+/g, ' ').trim() : search, telegram }
}

/**
 * A chat's name as the tag filter reads it: the name, and `#telegram` after it when the chat has messages that came from
 * or went to Telegram (`hasTelegram` in the chat's data). The name the user sees is not changed.
 */
export function nameForTags(chat: { name: string; hasTelegram?: boolean }): string {
  return chat.hasTelegram ? `${chat.name} #${TELEGRAM_TAG}` : chat.name
}
