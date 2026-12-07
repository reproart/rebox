// Rebox: lets the chat search index learn that a chat changed or was deleted, without chatStore
// depending on it (the index depends on chatStore).

type Listener = (sessionId: string) => void
const listeners = new Set<Listener>()

export function onChatChanged(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function notifyChatChanged(sessionId: string) {
  for (const listener of listeners) listener(sessionId)
}
