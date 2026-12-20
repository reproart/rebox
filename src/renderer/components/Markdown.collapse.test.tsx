// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BlockCodeCollapsedStateProvider, useBlockCodeCollapsedState } from './Markdown'

afterEach(cleanup)

describe('useBlockCodeCollapsedState', () => {
  it('works outside a chat (the artifact panel, an agent card, the manual): its own state, no provider needed', () => {
    const { result } = renderHook(() => useBlockCodeCollapsedState('x'))
    expect(result.current.collapsed).toBe(false)
    act(() => result.current.toggleCollapsed())
    expect(result.current.collapsed).toBe(true)
    act(() => result.current.setCollapsed(false))
    expect(result.current.collapsed).toBe(false)
  })

  it("inside a provider the state is the provider's, shared by id, and starts as it says", () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <BlockCodeCollapsedStateProvider defaultCollapsed>{children}</BlockCodeCollapsedStateProvider>
    )
    const { result } = renderHook(() => [useBlockCodeCollapsedState('a'), useBlockCodeCollapsedState('b')] as const, {
      wrapper,
    })
    expect(result.current[0].collapsed).toBe(true)
    act(() => result.current[0].toggleCollapsed())
    expect(result.current[0].collapsed).toBe(false)
    expect(result.current[1].collapsed).toBe(true)
  })
})
