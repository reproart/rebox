// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let small = false
vi.mock('./useScreenChange', () => ({ useIsSmallScreen: () => small }))

const { useHideSidebarAfterChoice } = await import('./useHideSidebarAfterChoice')
const { uiStore } = await import('@/stores/uiStore')

function choose() {
  const { result } = renderHook(() => useHideSidebarAfterChoice())
  act(() => result.current())
  return uiStore.getState().showSidebar
}

beforeEach(() => {
  small = false
  uiStore.setState({ showSidebar: true, hideSidebarAfterChoice: false })
})

describe('choosing an item of the sidebar', () => {
  it('leaves the sidebar open by default on a wide screen', () => {
    expect(choose()).toBe(true)
  })

  it('closes it when the user asked for that, and remembers the wish', () => {
    act(() => uiStore.getState().setHideSidebarAfterChoice(true))
    expect(choose()).toBe(false)
    expect(JSON.parse(localStorage.getItem('ui-store') ?? '{}').state.hideSidebarAfterChoice).toBe(true)
  })

  it('always closes it on a narrow screen', () => {
    small = true
    expect(choose()).toBe(false)
  })
})
