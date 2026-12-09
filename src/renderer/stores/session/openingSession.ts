import { useEffect } from 'react'
import { uiStore } from '../uiStore'

/**
 * Opening a long chat takes a moment: the page is busy drawing it and shows nothing meanwhile, so a click on
 * the chat seems to have done nothing. The chat's row in the list shows a spinner from the click until the
 * chat is on the screen. `openingSessionId` is that chat (not saved).
 */

/** A failsafe: the spinner never stays for ever, whatever went wrong */
const GIVE_UP_MS = 20_000

/** Runs `fn` after the browser has painted what was set before (the spinner), not in the same frame */
export const afterPaint = (fn: () => void) => requestAnimationFrame(() => setTimeout(fn, 0))

/**
 * Shows the spinner on the chat's row, lets it be painted, then opens the chat (`open`, which does the
 * heavy drawing). The next click on another chat takes over the spinner.
 */
export function openSessionWithProgress(
  sessionId: string,
  open: () => void,
  schedule: (fn: () => void) => void = afterPaint
) {
  const { setOpeningSessionId } = uiStore.getState()
  setOpeningSessionId(sessionId)
  schedule(open)
  setTimeout(() => {
    if (uiStore.getState().openingSessionId === sessionId) setOpeningSessionId(null)
  }, GIVE_UP_MS)
}

/**
 * For the chat's page: when the chat that was being opened is drawn (`shown`), the spinner goes, after the
 * frame that put the chat on the screen.
 */
export function useOpeningSessionDone(sessionId: string, shown: boolean) {
  useEffect(() => {
    if (!shown || uiStore.getState().openingSessionId !== sessionId) return
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        if (uiStore.getState().openingSessionId === sessionId) uiStore.getState().setOpeningSessionId(null)
      })
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [sessionId, shown])
}
