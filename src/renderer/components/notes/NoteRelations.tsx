import { Button, Text } from '@mantine/core'
import type { FolderNote, RelatedNotes } from '@shared/notes-folder'
import { IconFileText } from '@tabler/icons-react'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { notesFolder } from '@/packages/notes-folder'

/** Going through the list with the arrows does not ask about every note on the way */
const DELAY_MS = 300
const PREVIEW_CHARS = 300

/** What is linked with the open note or like it; null until it is known. A changed note keeps the last answer meanwhile */
export function useRelatedNotes(note: FolderNote | null): RelatedNotes | null {
  const [found, setFound] = useState<{ id: string; related: RelatedNotes | null } | null>(null)
  const id = note?.id
  const time = note?.mtimeMs
  // biome-ignore lint/correctness/useExhaustiveDependencies: the time of the file is a reason to ask again
  useEffect(() => {
    if (!id) return
    let alive = true
    const timer = setTimeout(() => {
      notesFolder
        .related(id)
        .then((related) => alive && setFound({ id, related }))
        // the note itself is still there to read
        .catch((e) => console.warn('[notes] related notes', e))
    }, DELAY_MS)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [id, time])
  return found && found.id === id ? found.related : null
}

function Row(props: { note: FolderNote; text?: string; onOpen: (note: FolderNote) => void; action?: ReactNode }) {
  const { note } = props
  return (
    <div className="flex items-center gap-2 rounded-md px-2 hover:bg-chatbox-background-secondary">
      <button
        type="button"
        data-testid="related-note"
        // the names of files say little at times: the start of the text does not take room on the page
        title={`${note.id}\n\n${note.preview.slice(0, PREVIEW_CHARS)}`}
        onClick={() => props.onOpen(note)}
        className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 border-0 bg-transparent px-0 py-1.5 text-left text-chatbox-primary"
      >
        <ScalableIcon icon={IconFileText} size={16} className="mt-[2px] flex-shrink-0 text-chatbox-tertiary" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{note.name}</span>
          {props.text && <span className="block truncate text-xs text-chatbox-tertiary">{props.text}</span>}
        </span>
      </button>
      {props.action}
    </div>
  )
}

function Section(props: { title: string; children: ReactNode }) {
  return (
    <section className="mt-3">
      <Text size="xs" fw={600} c="chatbox-tertiary" px={8} pb={2}>
        {props.title}
      </Text>
      {props.children}
    </section>
  )
}

/** Under a note: where it leads, what leads to it, and notes about the same thing that are not linked yet */
export function NoteRelations(props: {
  related: RelatedNotes
  onOpen: (note: FolderNote) => void
  /** writes a link to the note at the end of the open one */
  onLink: (note: FolderNote) => Promise<void>
}) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const { linksTo, linkedFrom } = props.related
  const similar = props.related.similar ?? []
  if (linksTo.length + linkedFrom.length + similar.length === 0) return null

  const link = async (note: FolderNote) => {
    setBusy(true)
    await props.onLink(note).finally(() => setBusy(false))
  }

  return (
    <div
      className="mt-6 border-0 border-t border-solid border-chatbox-border-primary pt-1"
      data-testid="note-relations"
    >
      {linksTo.length > 0 && (
        <Section title={t('Links to')}>
          {linksTo.map((note) => (
            <Row key={note.id} note={note} onOpen={props.onOpen} />
          ))}
        </Section>
      )}
      {linkedFrom.length > 0 && (
        <Section title={t('Linked from')}>
          {linkedFrom.map(({ note, text }) => (
            <Row key={note.id} note={note} text={text} onOpen={props.onOpen} />
          ))}
        </Section>
      )}
      {similar.length > 0 && (
        <Section title={t('Similar notes')}>
          {similar.map((note) => (
            <Row
              key={note.id}
              note={note}
              onOpen={props.onOpen}
              action={
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="gray"
                  disabled={busy}
                  title={t('Add a link to this note at the end of the text') ?? undefined}
                  onClick={() => void link(note)}
                >
                  {t('Link it')}
                </Button>
              }
            />
          ))}
        </Section>
      )}
    </div>
  )
}
