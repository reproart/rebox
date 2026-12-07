/**
 * Telegram connector: one Telegram bot linked to one Rebox chat. Messages the user sends the bot
 * from their own Telegram account go into that chat as if typed, and the answers go back. The
 * main process polls Telegram (src/main/telegram), the renderer runs the chat (src/renderer/packages/telegram).
 */

export type TelegramState = 'off' | 'connecting' | 'waiting-pairing' | 'connected' | 'error'

export interface TelegramStatus {
  state: TelegramState
  bot?: { id: number; username: string }
  /** shown while no Telegram account is linked yet: the user sends it to the bot */
  pairingCode?: string
  user?: { id: number; name: string }
  /** the Rebox chat the bot is linked to */
  sessionId?: string
  /** messages from Telegram run without Shell and without changing files (default on) */
  restrictedTools: boolean
  /** answers to messages typed on the computer go to Telegram too (default off) */
  mirrorAll: boolean
  /** instructions added to the request of every message that comes from Telegram; '' for none */
  answerPrompt: string
  error?: string
  /** messages that wait for the Rebox window to open */
  pending: number
}

/** A message from the linked Telegram account, on its way into the chat */
export interface TelegramIncoming {
  sessionId: string
  text: string
  restricted: boolean
  /** the instructions for answering it (see TelegramStatus.answerPrompt); '' for none */
  prompt: string
}

export interface TelegramReply {
  sessionId: string
  /** the answer text (markdown); for a failed or stopped answer, a short note */
  text: string
  /** 'telegram': the answer to a message that came from Telegram; 'local': typed on the computer */
  origin: 'telegram' | 'local'
}

export const TELEGRAM_MAX_MESSAGE = 4096

export const TELEGRAM_PROMPT_MAX = 2000

/**
 * What the model is told about a message from Telegram, unless the user wrote something else.
 * These are limits of Telegram, not tastes: a diagram or a formula does not render there.
 */
export const TELEGRAM_DEFAULT_PROMPT =
  'You are being read in Telegram on a phone. Answer briefly and to the point, in a few short paragraphs. ' +
  'Do not use Mermaid diagrams, LaTeX formulas or tables wider than a phone screen: Telegram does not draw them. ' +
  'Bold, italics, inline code, code blocks, links, quotes and simple lists work. ' +
  'If the full answer is long, give the main points and offer to continue.'
