import { getDefaultStore } from 'jotai'
import { useEffect } from 'react'
import { navigateToSettings } from '@/modals/Settings'
import { router } from '@/router'
import { uiStore } from '@/stores/uiStore'
import { getOS } from '../packages/navigator'
import platform from '../platform'
import { currentSessionIdAtom } from '../stores/atoms'
import { switchToIndex, switchToNext } from '../stores/sessionActions'
import * as dom from './dom'
import { useIsSmallScreen } from './useScreenChange'

/** The key goes to something that takes text (a field, an editor) or to a window on top of the page */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable || /^(input|textarea|select)$/i.test(target.tagName)) return true
  return !!target.closest('[role="dialog"], [role="menu"], [role="listbox"]')
}

export default function useShortcut() {
  const isSmallScreen = useIsSmallScreen()

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      keyboardShortcut(e)
    }
    const focusMessageInput = () => {
      // 大屏幕下，窗口显示时自动聚焦输入框
      if (!isSmallScreen) {
        dom.focusMessageInput()
      }
    }
    const cancelOnFocus = platform.onWindowFocused(focusMessageInput)
    const cancelOnShow = platform.onWindowShow(focusMessageInput)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      cancelOnFocus()
      cancelOnShow()
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isSmallScreen])

  function keyboardShortcut(e: KeyboardEvent) {
    // 这里不用 e.key 是因为 alt、 option、shift 都会改变 e.key 的值
    const shift = e.shiftKey

    const ctrlKey = getOS() === 'Mac' ? e.metaKey : e.ctrlKey

    // the reading mode: Ctrl/Cmd+Shift+R folds the input box away and brings it back (see InputBoxFold). Only in a
    // chat (the box is folded there only)
    if (e.code === 'KeyR' && ctrlKey && shift && !e.altKey) {
      if (document.querySelector('[data-testid="input-box-holder"]')) {
        e.preventDefault()
        if (uiStore.getState().inputCollapsed) dom.revealMessageInput()
        else uiStore.getState().setInputCollapsed(true)
      }
      return
    }
    // a key typed while the box is folded brings it back and goes into it: nobody loses the first letter
    if (
      uiStore.getState().inputCollapsed &&
      e.key.length === 1 &&
      e.key !== ' ' && // the space scrolls the page, as in any reader
      !ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      !e.ctrlKey &&
      !isTypingTarget(e.target)
    ) {
      e.preventDefault()
      const key = e.key
      dom.revealMessageInput(() => document.execCommand('insertText', false, key))
      return
    }

    if (e.key === 'i' && ctrlKey) {
      dom.revealMessageInput()
      return
    }
    if (e.key === 'e' && ctrlKey) {
      dom.revealMessageInput()
      // Toggle session-level web browsing mode using cached display value
      const sessionId = getDefaultStore().get(currentSessionIdAtom) || 'new'
      uiStore.getState().toggleSessionWebBrowsing(sessionId)
      return
    }

    // 创建新会话 CmdOrCtrl + N
    if (e.key === 'n' && ctrlKey && !shift) {
      router.navigate({
        to: '/',
      })
      return
    }
    // 创建新图片会话 CmdOrCtrl + Shift + N
    if (e.key === 'n' && ctrlKey && shift) {
      router.navigate({
        to: '/image-creator',
      })
      return
    }
    if (e.code === 'Tab' && ctrlKey && !shift) {
      switchToNext()
    }
    if (e.code === 'Tab' && ctrlKey && shift) {
      switchToNext(true)
    }
    for (let i = 1; i <= 9; i++) {
      if (e.code === `Digit${i}` && ctrlKey) {
        switchToIndex(i - 1)
      }
    }

    // find in this chat: only where a chat is, and not under a window
    if (e.code === 'KeyF' && ctrlKey && !shift && !e.altKey) {
      const holder = document.querySelector('[data-testid="input-box-holder"]')
      const sessionId = getDefaultStore().get(currentSessionIdAtom)
      if (holder && sessionId && !uiStore.getState().openSearchDialog) {
        e.preventDefault()
        uiStore.getState().openChatFind(sessionId)
      }
      return
    }

    if (e.key === 'k' && ctrlKey) {
      const openSearchDialog = uiStore.getState().openSearchDialog
      if (openSearchDialog) {
        uiStore.setState({ openSearchDialog: false })
      } else {
        uiStore.setState({ openSearchDialog: true })
      }
    }
    if (e.key === ',' && ctrlKey) {
      e.preventDefault()
      navigateToSettings()
      return
    }
  }
}
