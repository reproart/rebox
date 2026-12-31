// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import type { CopilotDetail } from '@shared/types'
import { act, cleanup, render, renderHook, screen, fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
const copilots: CopilotDetail[] = [
  { id: 'tr', name: 'Translator', prompt: 'Translate to English.', profile: { temperature: 0.2 } },
  { id: 'cr', name: 'Code reviewer', prompt: 'Review the code.' },
  { id: 'ts', name: 'Transcriber', prompt: 'Clean up a transcript.', description: 'Fixes dictated text' },
]
vi.mock('@/hooks/useCopilots', () => ({ useMyCopilots: () => ({ copilots }) }))
vi.mock('@/hooks/knowledge-base', () => ({ useKnowledgeBases: () => ({ data: [] }) }))
vi.mock('@/hooks/zim', () => ({ useZimLibrary: () => ({ status: null }) }))
const readPrompt = vi.fn(async () => 'Add up the lines.')
const prompts = [{ id: 'p1', name: 'Transcript check', detail: 'Add up the lines.', text: 'x' }]
vi.mock('@/hooks/usePrompts', () => ({ usePrompts: () => ({ prompts, read: readPrompt }) }))
vi.mock('@/components/Image', () => ({ ImageInStorage: () => null }))

const { useCopilotSlash } = await import('./useCopilotSlash')
type SlashItem = import('./useCopilotSlash').SlashItem
const { CopilotSlashMenu } = await import('./CopilotSlashMenu')
const { uiStore } = await import('@/stores/uiStore')

// jsdom has neither
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
  onchange: null,
})) as never
Element.prototype.scrollIntoView ??= () => {}

const key = (k: string, extra: Partial<React.KeyboardEvent> = {}) =>
  ({
    key: k,
    preventDefault: vi.fn(),
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...extra,
  }) as unknown as React.KeyboardEvent

function setup() {
  const clearInput = vi.fn()
  const focusInput = vi.fn()
  const setInput = vi.fn()
  const hook = renderHook(() => useCopilotSlash({ clearInput, focusInput, setInput }))
  return { ...hook, clearInput, focusInput, setInput }
}

/** The names in the list, prompts marked */
const names = (items: SlashItem[]) =>
  items.map((i) => (i.kind === 'copilot' ? i.copilot.name : `prompt: ${i.prompt.name}`))
const asItems = (list: CopilotDetail[]): SlashItem[] => list.map((copilot) => ({ kind: 'copilot', copilot }))

beforeEach(() => uiStore.getState().setCopilotNext(null))
afterEach(cleanup)

describe('calling a copilot with a slash', () => {
  it('opens the list only for a slash and a name, and filters it', () => {
    const { result } = setup()
    expect(result.current.menu.open).toBe(false)
    act(() => result.current.onValueChange('/'))
    expect(names(result.current.menu.items)).toEqual([
      'Translator',
      'Code reviewer',
      'Transcriber',
      'prompt: Transcript check',
    ])
    act(() => result.current.onValueChange('/tran'))
    expect(names(result.current.menu.items)).toEqual(['Translator', 'Transcriber', 'prompt: Transcript check'])
    act(() => result.current.onValueChange('/zzz'))
    expect(result.current.menu.open).toBe(false)
    act(() => result.current.onValueChange('hello /tran'))
    expect(result.current.menu.open).toBe(false)
  })

  it('moves with the arrows and picks with Enter: the input is cleared and the copilot is on the next message', () => {
    const { result, clearInput, focusInput } = setup()
    act(() => result.current.onValueChange('/tran'))
    const down = key('ArrowDown')
    let consumed = false
    act(() => {
      consumed = result.current.handleKeyDown(down)
    })
    expect(consumed).toBe(true)
    expect(down.preventDefault).toHaveBeenCalled()
    expect(result.current.menu.index).toBe(1)
    const enter = key('Enter')
    act(() => {
      consumed = result.current.handleKeyDown(enter)
    })
    expect(consumed).toBe(true)
    expect(clearInput).toHaveBeenCalled()
    expect(focusInput).toHaveBeenCalled()
    expect(uiStore.getState().copilotNext).toMatchObject({
      id: 'ts',
      name: 'Transcriber',
      prompt: 'Clean up a transcript.',
    })
    expect(result.current.menu.open).toBe(false)
  })

  it('keeps the profile of the copilot on the message it picked', () => {
    const { result } = setup()
    act(() => result.current.onValueChange('/trans'))
    act(() => {
      result.current.handleKeyDown(key('Tab'))
    })
    expect(uiStore.getState().copilotNext).toMatchObject({ id: 'tr', profile: { temperature: 0.2 } })
  })

  it('leaves keys alone when the list is closed, and closes on Escape until the text changes', () => {
    const { result } = setup()
    expect(result.current.handleKeyDown(key('Enter'))).toBe(false)
    act(() => result.current.onValueChange('/tr'))
    let consumed = false
    act(() => {
      consumed = result.current.handleKeyDown(key('Escape'))
    })
    expect(consumed).toBe(true)
    expect(result.current.menu.open).toBe(false)
    expect(result.current.handleKeyDown(key('Enter'))).toBe(false)
    act(() => result.current.onValueChange('/tra'))
    expect(result.current.menu.open).toBe(true)
  })

  it('puts the text of a prompt into the input, and calls no copilot', async () => {
    const { result, setInput } = setup()
    act(() => result.current.onValueChange('/transcript'))
    expect(names(result.current.menu.items)).toEqual(['prompt: Transcript check'])
    await act(async () => {
      result.current.handleKeyDown(key('Enter'))
    })
    expect(setInput).toHaveBeenCalledWith('Add up the lines.')
    expect(uiStore.getState().copilotNext).toBeNull()
  })

  it('does not take Shift+Enter or Ctrl+Enter, which the input box may use to send', () => {
    const { result } = setup()
    act(() => result.current.onValueChange('/tr'))
    expect(result.current.handleKeyDown(key('Enter', { shiftKey: true }))).toBe(false)
    expect(result.current.handleKeyDown(key('Enter', { ctrlKey: true }))).toBe(false)
    expect(uiStore.getState().copilotNext).toBeNull()
  })
})

describe('the list of copilots', () => {
  it('shows names and what they are for, and picks on press without taking the focus from the input', () => {
    const onPick = vi.fn()
    render(
      <MantineProvider>
        <CopilotSlashMenu open items={asItems(copilots)} index={0} onPick={onPick} onHover={() => {}} />
      </MantineProvider>
    )
    expect(screen.getByText('Fixes dictated text')).toBeTruthy()
    expect(screen.getByText('Review the code.')).toBeTruthy()
    const press = fireEvent.mouseDown(screen.getByText('Code reviewer'))
    expect(press).toBe(false) // preventDefault: the input keeps its focus
    expect(onPick).toHaveBeenCalledWith({ kind: 'copilot', copilot: copilots[1] })
  })

  it('closes without an error where scrolling gives a promise, as in newer Chromium', () => {
    const before = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = (() => Promise.resolve()) as never
    const list = (open: boolean) => (
      <MantineProvider>
        <CopilotSlashMenu open={open} items={asItems(copilots)} index={0} onPick={() => {}} onHover={() => {}} />
      </MantineProvider>
    )
    try {
      const { rerender } = render(list(true))
      expect(() => rerender(list(false))).not.toThrow()
    } finally {
      Element.prototype.scrollIntoView = before
    }
  })

  it('shows nothing when closed', () => {
    const { container } = render(
      <CopilotSlashMenu open={false} items={asItems(copilots)} index={0} onPick={() => {}} onHover={() => {}} />
    )
    expect(container.innerHTML).toBe('')
  })
})
