// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { uiStore } = await import('../uiStore')
const { openSessionWithProgress, useOpeningSessionDone } = await import('./openingSession')

beforeEach(() => {
  vi.useFakeTimers()
  uiStore.getState().setOpeningSessionId(null)
})
afterEach(() => vi.useRealTimers())

describe('openSessionWithProgress', () => {
  it('shows the spinner first and opens the chat only after the frame was painted', () => {
    const open = vi.fn()
    let paint: () => void = () => undefined
    openSessionWithProgress('a', open, (fn) => {
      paint = fn
    })
    expect(uiStore.getState().openingSessionId).toBe('a')
    expect(open).not.toHaveBeenCalled() // the page would be busy drawing and the spinner would never show
    paint()
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('lets the next click take over the spinner, and gives up after a while', () => {
    openSessionWithProgress(
      'a',
      () => undefined,
      () => undefined
    )
    openSessionWithProgress(
      'b',
      () => undefined,
      () => undefined
    )
    expect(uiStore.getState().openingSessionId).toBe('b')
    vi.advanceTimersByTime(20_001)
    expect(uiStore.getState().openingSessionId).toBeNull()
  })
})

describe('useOpeningSessionDone', () => {
  const frames = () => vi.advanceTimersByTime(50)

  it('clears the spinner of this chat two frames after it is shown', () => {
    uiStore.getState().setOpeningSessionId('a')
    const { rerender } = renderHook(({ shown }) => useOpeningSessionDone('a', shown), {
      initialProps: { shown: false },
    })
    frames()
    expect(uiStore.getState().openingSessionId).toBe('a') // not drawn yet: it stays
    rerender({ shown: true })
    frames()
    expect(uiStore.getState().openingSessionId).toBeNull()
  })

  it('leaves the spinner of another chat alone', () => {
    uiStore.getState().setOpeningSessionId('b')
    renderHook(() => useOpeningSessionDone('a', true))
    frames()
    expect(uiStore.getState().openingSessionId).toBe('b')
  })
})
