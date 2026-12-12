// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import type { SessionMetaRecord } from '@shared/types'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const meta = (id: string, name: string, hidden = false) =>
  ({ id, name, hidden, sortOrder: 1, createdAt: 1 }) as SessionMetaRecord
const chats = [
  meta('1', 'Report #work #q4'),
  meta('2', 'Budget #work'),
  meta('3', 'Garden #personal'),
  meta('4', 'Secret #hidden', true),
  meta('5', 'No tags'),
]
const notes: { id: string; text: string }[] = []
vi.mock('@/hooks/useNotes', () => ({ useNotes: () => ({ notes }) }))
vi.mock('@/stores/chatStore', () => ({ useAllSessionMeta: (enabled: boolean) => (enabled ? chats : null) }))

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
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never

const { TagFilterButton, ActiveTagFilter } = await import('./TagFilter')
const { uiStore } = await import('@/stores/uiStore')

beforeEach(() => {
  uiStore.getState().setTagFilter([])
  notes.length = 0
})
afterEach(cleanup)

const renderButton = () =>
  render(
    <MantineProvider env="test">
      <TagFilterButton />
      <ActiveTagFilter />
    </MantineProvider>
  )

describe('the tag filter', () => {
  it('lists the tags of the chat names without the # and without counts, the most used first, hidden chats left out', () => {
    renderButton()
    fireEvent.click(screen.getByLabelText('Filter by tag'))
    const chips = Array.from(screen.getByRole('dialog').querySelectorAll('.mantine-Badge-label')).map(
      (e) => e.textContent
    )
    expect(chips).toEqual(['work', 'personal', 'q4'])
    expect(screen.getByRole('dialog').textContent).not.toMatch(/[#·]/)
  })

  it('counts the tags of notes together with those of chats', () => {
    notes.push({ id: 'n1', text: 'Check the contract #work' }, { id: 'n2', text: 'Idea #ideas' })
    renderButton()
    fireEvent.click(screen.getByLabelText('Filter by tag'))
    const chips = Array.from(screen.getByRole('dialog').querySelectorAll('.mantine-Badge-label')).map(
      (e) => e.textContent
    )
    // work is on two chats and one note: the most used, first
    expect(chips[0]).toBe('work')
    expect(chips).toContain('ideas')
  })

  it('narrows with each tag chosen, shows the chosen ones in a row with a cross, and clears', () => {
    renderButton()
    fireEvent.click(screen.getByLabelText('Filter by tag'))
    fireEvent.click(screen.getByText('work'))
    // choosing a tag closes the window; for a second one it is opened again
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByLabelText('Filter by tag'))
    fireEvent.click(screen.getByText('q4'))
    expect(uiStore.getState().tagFilter).toEqual(['work', 'q4'])
    // the row under the header names them
    expect(screen.getByText('work')).toBeTruthy()
    fireEvent.click(screen.getAllByLabelText('Remove')[0])
    expect(uiStore.getState().tagFilter).toEqual(['q4'])
    fireEvent.click(screen.getAllByText('Clear')[0])
    expect(uiStore.getState().tagFilter).toEqual([])
  })

  it('says how to make a tag when there are none, and shows no row when nothing is chosen', () => {
    chats.splice(0, chats.length, meta('9', 'Plain'))
    renderButton()
    fireEvent.click(screen.getByLabelText('Filter by tag'))
    expect(screen.getByText(/Write a tag in a chat name/)).toBeTruthy()
    expect(screen.queryByText('Clear')).toBeNull()
  })

  it('has no Clear button in the window: the row of chosen tags has it', () => {
    uiStore.getState().setTagFilter(['work'])
    renderButton()
    fireEvent.click(screen.getByLabelText('Filter by tag'))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).not.toContain('Clear')
    expect(screen.getAllByText('Clear')).toHaveLength(1)
  })
})
