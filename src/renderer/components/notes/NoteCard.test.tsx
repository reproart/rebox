// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import type { Note } from '@shared/notes'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
// the text of a note is drawn by the Markdown component, which is heavy; here it is only text
vi.mock('@/components/Markdown', () => ({
  default: ({ children }: { children: string }) => <p>{children}</p>,
  BlockCodeCollapsedStateProvider: ({ children }: { children: unknown }) => <>{children}</>,
}))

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

const { NoteCard } = await import('./NoteCard')
const { NewNote } = await import('./NewNote')
const { uiStore } = await import('@/stores/uiStore')

const note: Note = {
  id: 'n1',
  text: 'Check the contract #work',
  createdAt: new Date(2026, 11, 10, 15, 30).getTime(),
  source: { sessionId: 's1', sessionName: 'Contracts chat', messageId: 'm1' },
}

function setup(over: { sourceExists?: boolean; note?: Note } = {}) {
  const handlers = {
    onOpenSource: vi.fn(),
    onStartChat: vi.fn(),
    onCopy: vi.fn(),
    onSaveFile: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
  }
  render(
    <MantineProvider env="test">
      <NoteCard note={over.note ?? note} sourceExists={over.sourceExists ?? true} {...handlers} />
    </MantineProvider>
  )
  return handlers
}

beforeEach(() => uiStore.getState().setTagFilter([]))
afterEach(cleanup)

describe('a note card', () => {
  it('shows the text, the chat it came from as a way back, and the controls under it', () => {
    const h = setup()
    expect(screen.getByText('Check the contract #work')).toBeTruthy()
    fireEvent.click(screen.getByText('Contracts chat'))
    expect(h.onOpenSource).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    fireEvent.click(screen.getByRole('button', { name: 'Start a chat with this' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save as file' }))
    expect(h.onCopy).toHaveBeenCalled()
    expect(h.onStartChat).toHaveBeenCalled()
    expect(h.onSaveFile).toHaveBeenCalled()
  })

  it('shows only the name of a chat that is gone, not a way to it', () => {
    setup({ sourceExists: false })
    expect(screen.getByText('Contracts chat').closest('button')).toBeNull()
  })

  it('shows its tags as buttons that filter by them', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: '#work' }))
    expect(uiStore.getState().tagFilter).toEqual(['work'])
  })

  it('edits the text and saves it; an empty text cannot be saved; cancel leaves it', () => {
    const h = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const box = screen.getByLabelText('Note') as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'Check the contract #work #q4' } })
    fireEvent.click(screen.getByText('Save'))
    expect(h.onEdit).toHaveBeenCalledWith('Check the contract #work #q4')
    cleanup()
    const h2 = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: '   ' } })
    expect((screen.getByText('Save').closest('button') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByText('cancel'))
    expect(h2.onEdit).not.toHaveBeenCalled()
    expect(screen.getByText('Check the contract #work')).toBeTruthy()
  })

  it('asks before it deletes', () => {
    const h = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(h.onDelete).not.toHaveBeenCalled()
    expect(screen.getByText('Delete this note?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(h.onDelete).toHaveBeenCalled()
  })

  it('has no way back for a note that did not come from a chat', () => {
    setup({ note: { id: 'n2', text: 'Typed by hand', createdAt: 1 } })
    expect(screen.queryByText('Contracts chat')).toBeNull()
  })
})

describe('NewNote', () => {
  it('saves what is written, and does not save an empty text', () => {
    const onSave = vi.fn()
    const onCancel = vi.fn()
    render(
      <MantineProvider env="test">
        <NewNote onSave={onSave} onCancel={onCancel} />
      </MantineProvider>
    )
    const save = screen.getByText('Save').closest('button') as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('New note'), { target: { value: 'Idea #work' } })
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    expect(onSave).toHaveBeenCalledWith('Idea #work')
    fireEvent.click(screen.getByText('cancel'))
    expect(onCancel).toHaveBeenCalled()
  })
})
