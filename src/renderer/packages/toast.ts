import { toast } from 'sonner'

type ErrorToastMessage = Parameters<typeof toast.error>[0]
type ErrorToastOptions = Parameters<typeof toast.error>[1]

/**
 * An error toast. Rebox: Chatbox also sent the text of every error toast to Microsoft Translator
 * (Google as a fallback) when the interface wasn't English, without asking; the text can name
 * files, links and request ids, so errors are shown as they are. Translating an error in a chat
 * is still possible with the Translate button on the message.
 */
export function toastError(message: ErrorToastMessage, options?: ErrorToastOptions): void {
  const id = options?.id ?? `toast-error-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  toast.error(message, { ...options, id })
}
