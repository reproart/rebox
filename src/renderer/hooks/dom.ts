import { uiStore } from '@/stores/uiStore'
// 有时候直接操作 DOM 依然是最方便、性能最好的方式，这里对 DOM 操作进行统一管理

// ------ 消息输入框 ------

export const InputBoxID = 'input-box-2024-02-22'

export function getInputBoxHeight(): number {
  const element = document.getElementById(InputBoxID)
  if (!element) {
    return 0
  }
  return element.clientHeight
}

// ------ 消息输入框表单(input) ------

export const messageInputID = 'message-input'

export const focusMessageInput = () => {
  document.getElementById(messageInputID)?.focus()
}

/** Brings the input box back from the reading mode (see InputBoxFold) and puts the cursor in it; `then` runs once it is there */
export function revealMessageInput(then?: (el: HTMLElement) => void) {
  const ui = uiStore.getState()
  const wasFolded = ui.inputCollapsed
  if (wasFolded) ui.setInputCollapsed(false)
  const focus = () => {
    const el = document.getElementById(messageInputID)
    if (!el) return
    el.focus()
    then?.(el)
  }
  // a folded box is not displayed until the next frame: it cannot be focused before
  if (wasFolded) setTimeout(focus, 0)
  else focus()
}

// 将光标位置设置为文本末尾
export function setMessageInputCursorToEnd() {
  const dom = document.getElementById(messageInputID) as HTMLTextAreaElement
  if (!dom) {
    return
  }
  dom.selectionStart = dom.selectionEnd = dom.value.length
  setTimeout(() => {
    dom.scrollTop = dom.scrollHeight
  }, 20) // 等待 React 状态更新
}
