import { getSession } from './chatStore'
import { getAllMessageList } from './sessionHelpers'
import { uiStore } from './uiStore'

// scrollToMessage 滚动到指定消息，如果消息不存在则返回 false
export async function scrollToMessage(
  sessionId: string,
  msgId: string,
  align: 'start' | 'center' | 'end' = 'start',
  behavior: 'auto' | 'smooth' = 'auto' // 'auto' 立即滚动到指定位置，'smooth' 平滑滚动到指定位置
): Promise<boolean> {
  const session = await getSession(sessionId)
  if (!session) {
    return false
  }
  const currentMessages = getAllMessageList(session)
  if (!currentMessages) {
    return false
  }
  const index = currentMessages.findIndex((msg) => msg.id === msgId)
  if (index === -1) {
    return false
  }
  scrollToIndex(index, align, behavior)
  return true
}

let jumping = false
/** A chat is being opened at one of its messages (see showMessage): it must not go to its end meanwhile */
export const isJumping = () => jumping

/** Shows a message of a chat that has just been opened: tries until the list is there */
export async function showMessage(sessionId: string, msgId: string): Promise<void> {
  jumping = true
  try {
    for (let i = 0; i < 12; i++) {
      await scrollToMessage(sessionId, msgId)
      await new Promise((resolve) => setTimeout(resolve, 150))
      const list = uiStore.getState().messageListElement?.current
      // once more after it is there: the heights of the messages above are known only now
      if (list?.querySelector(`[data-message-id="${CSS.escape(msgId)}"]`)) {
        await scrollToMessage(sessionId, msgId)
        return
      }
    }
  } finally {
    // longer than the jump to the end waits when the page of the chats opens
    setTimeout(() => {
      jumping = false
    }, 300)
  }
}

export function scrollToIndex(
  index: number | 'LAST',
  align: 'start' | 'center' | 'end' = 'start',
  behavior: 'auto' | 'smooth' = 'auto' // 'auto' 立即滚动到指定位置，'smooth' 平滑滚动到指定位置
) {
  const virtuoso = uiStore.getState().messageScrolling
  virtuoso?.current?.scrollToIndex({ index, align, behavior })
}

export function scrollToTop(behavior: 'auto' | 'smooth' = 'auto') {
  clearAutoScroll()
  return scrollToIndex(0, 'start', behavior)
}

export function scrollToBottom(behavior: 'auto' | 'smooth' = 'auto') {
  clearAutoScroll()
  return scrollToIndex('LAST', 'end', behavior)
}

let autoScrollTask: {
  id: string
  task: {
    msgId: string
    align: 'start' | 'center' | 'end'
    behavior: 'auto' | 'smooth'
  }
} | null = null

export function startAutoScroll(
  msgId: string,
  align: 'start' | 'center' | 'end' = 'start',
  behavior: 'auto' | 'smooth' = 'auto' // 'auto' 立即滚动到指定位置，'smooth' 平滑滚动到指定位置
): string {
  const newTask = { msgId, align, behavior }
  const newId = JSON.stringify(newTask)
  if (autoScrollTask) {
    if (autoScrollTask.id === newId) {
      return autoScrollTask.id
    } else {
      clearAutoScroll()
    }
  }
  autoScrollTask = {
    id: newId,
    task: newTask,
  }
  return newId
}

export function clearAutoScroll(id?: string) {
  if (!autoScrollTask) {
    return true
  }
  if (id && id !== autoScrollTask.id) {
    return false
  }
  autoScrollTask = null
  return true
}

export function getMessageListViewportHeight() {
  const messageListElement = uiStore.getState().messageListElement
  if (!messageListElement) {
    return 0
  }
  return messageListElement.current?.clientHeight ?? 0
}
