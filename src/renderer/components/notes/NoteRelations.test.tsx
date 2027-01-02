// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import type { FolderNote, RelatedNotes } from '@shared/notes-folder'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/packages/notes-folder', () => ({ notesFolder: {} }))
window.matchMedia ??= (() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })) as never

const { NoteRelations } = await import('./NoteRelations')
afterEach(cleanup)

const note = (name: string) => ({ id: `${name}.md`, name, folder: '', preview: `About ${name}` }) as FolderNote
const show = (related: Partial<RelatedNotes>, onLink = vi.fn(async () => undefined), onOpen = vi.fn()) => {
  render(
    <MantineProvider env="test">
      <NoteRelations
        related={{ linksTo: [], linkedFrom: [], similar: null, names: [], ...related }}
        onOpen={onOpen}
        onLink={onLink}
      />
    </MantineProvider>
  )
  return { onLink, onOpen }
}

it('shows only the parts that have something, and nothing for a note alone', () => {
  show({})
  expect(screen.queryByTestId('note-relations')).toBeNull()
  cleanup()
  show({ linkedFrom: [{ note: note('plan'), text: 'see [[a]]' }], similar: [] })
  expect(screen.getByText('Linked from')).toBeTruthy()
  expect(screen.getByText('see [[a]]')).toBeTruthy()
  expect(screen.queryByText('Similar notes')).toBeNull()
  expect(screen.queryByText('Link it')).toBeNull()
})

it('opens a similar note by its name and links it by the button', async () => {
  const { onLink, onOpen } = show({ similar: [note('soup')] })
  fireEvent.click(screen.getByText('soup'))
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'soup.md' }))
  expect(onLink).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Link it'))
  await waitFor(() => expect(onLink).toHaveBeenCalledWith(expect.objectContaining({ id: 'soup.md' })))
  expect(onOpen).toHaveBeenCalledTimes(1)
})
