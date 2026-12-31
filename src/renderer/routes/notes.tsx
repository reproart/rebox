import { Flex, Stack, Text } from '@mantine/core'
import { type FragmentKind, fragmentKind, promptText, toggleTaskLine } from '@shared/fragments'
import { displayName } from '@shared/tags'
import { appendTags } from '@shared/note-ai'
import { hasAllTags, tagCounts } from '@shared/tags'
import { searchNotes } from '@shared/notes'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NoteEditor } from '@/components/notes/NoteEditor'
import { NoteCard } from '@/components/notes/NoteCard'
import { Chip } from '@/components/common/Chip'
import Page from '@/components/layout/Page'
import { formatSelectionQuote } from '@/components/chat/SelectionReply'
import { FolderNotes } from '@/components/notes/FolderNotes'
import { NotesControls, NotesTitle, useChosenTagList } from '@/components/notes/NotesChrome'
import { useNotes } from '@/hooks/useNotes'
import { askAboutNotesOnce } from '@/packages/notes-access'
import { useViewPaging } from '@/hooks/useViewPaging'
import { useNoteAi } from '@/packages/note-ai/useNoteAi'
import { copyToClipboard } from '@/packages/navigator'
import platform from '@/platform'
import { useAllSessionMeta } from '@/stores/chatStore'
import * as toastActions from '@/stores/toastActions'
import { useSettingsStore } from '@/stores/settingsStore'
import { useUIStore } from '@/stores/uiStore'
import { answerFileName, embedLibraryPictures, markdownFileContent, type PictureData } from '@/utils/answer-file'

export const Route = createFileRoute('/notes')({
  component: NotesPage,
  /** `open`: the note to open, by its id, or the file of the notes folder (from the start screen) */
  validateSearch: (search: Record<string, unknown>): { open?: string; at?: number } => ({
    open: typeof search.open === 'string' ? search.open : undefined,
    // the search window may open the same one again
    at: typeof search.at === 'number' ? search.at : undefined,
  }),
})

function NotesPage() {
  const folder = useSettingsStore((s) => s.notesFolder)
  const source = useUIStore((s) => s.notesSource)
  const { open, at } = Route.useSearch()
  // the folder's notes stand beside the app's own: shown only when a folder is chosen and the switch is on it
  if (platform.type === 'desktop' && folder?.trim() && source === 'folder') return <FolderNotes open={open} at={at} />
  // a new page for each note that is opened from elsewhere
  return <ReboxNotes key={`${open ?? ''}${at ?? ''}`} />
}

function ReboxNotes() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { notes, add, update, remove } = useNotes()
  const ai = useNoteAi()
  const tagFilter = useUIStore((s) => s.tagFilter)
  const setQuote = useUIStore((s) => s.setQuote)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [kind, setKind] = useState<FragmentKind | null>(null)
  const widthFull = useUIStore((s) => s.widthFull)
  // up and down move by a page, a click beside the column of notes turns it
  const sheet = useRef<HTMLDivElement>(null)
  const column = useRef<HTMLDivElement>(null)
  const paging = useViewPaging({
    scroller: () => sheet.current?.parentElement ?? null,
    column: () => column.current,
  })
  /** the note the editor is open on: 'new' for a note being written, a note's id, or none */
  const { open } = Route.useSearch()
  const [editing, setEditing] = useState<'new' | string | null>(open ?? null)
  const chats = useAllSessionMeta(true)
  const chatIds = useMemo(() => new Set((chats ?? []).map((c) => c.id)), [chats])

  const shown = useMemo(
    () =>
      searchNotes(notes, query).filter(
        (n) => hasAllTags(n.text, tagFilter) && (kind === null || fragmentKind(n.text) === kind)
      ),
    [notes, query, tagFilter, kind]
  )
  // the choice of a kind is there once there is more than one
  const kinds = useMemo(() => new Set(notes.map((n) => fragmentKind(n.text))), [notes])

  const startChat = (text: string) => {
    // the same quote as "Reply" makes: the note goes into the input of a new chat, ready to be asked about
    setQuote(formatSelectionQuote(text))
    void navigate({ to: '/' })
  }
  const saveFile = async (text: string) => {
    // pictures of an offline library mean nothing outside the app: they go into the file as data
    const content =
      platform.type === 'desktop'
        ? await embedLibraryPictures(
            text,
            (src) => window.electronAPI.invoke('image:data', src) as Promise<PictureData>
          )
        : text
    await platform.exporter.exportTextFile(answerFileName(text), markdownFileContent(content))
  }

  // the tags that the notes carry, with how many notes have each
  const counts = useMemo(() => tagCounts(notes.map((n) => n.text)), [notes])
  const tagList = useChosenTagList(counts)

  const edited = editing && editing !== 'new' ? notes.find((n) => n.id === editing) : undefined
  if (editing && (editing === 'new' || edited)) {
    const date = edited
      ? new Date(edited.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
      : ''
    return (
      <Page title={t('Notes')}>
        <NoteEditor
          // a new editor for each note, so that nothing of the last one stays in it
          key={editing}
          initial={edited?.text ?? ''}
          ai={ai}
          title={
            edited ? (
              <Text size="sm" c="chatbox-tertiary" truncate>
                {date}
                {edited.source ? ` · ${displayName(edited.source.sessionName)}` : ''}
              </Text>
            ) : (
              <Text size="sm" fw={500}>
                {t('New note')}
              </Text>
            )
          }
          onSave={(text) => {
            if (edited) void update(edited.id, text)
            else void add(text).then((note) => note && askAboutNotesOnce())
            setEditing(null)
          }}
          onCancel={() => setEditing(null)}
        />
      </Page>
    )
  }

  const title = <NotesTitle onNew={() => setEditing('new')} />
  const controls = (
    <NotesControls
      query={query}
      setQuery={setQuery}
      searching={searching}
      setSearching={setSearching}
      tagList={tagList}
    />
  )

  return (
    <Page title={title} right={controls}>
      {/* no frames: the notes stand one under another as the messages of a chat do, as wide as the chat is */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a click on the empty field turns the page */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the arrows do the same from the keyboard */}
      <div ref={sheet} className="min-h-full" {...paging}>
        <Stack ref={column} className={widthFull ? 'w-full' : 'max-w-narrow mx-auto w-full'} px="md" py="xs" gap={0}>
          {(kinds.size > 1 || kind !== null) && (
            <Flex
              gap={4}
              wrap="wrap"
              pb="xs"
              role="group"
              aria-label={t('Kind') ?? 'Kind'}
              data-testid="fragment-kinds"
            >
              {(
                [
                  [null, t('Everything')],
                  ['note', t('Plain notes')],
                  ['prompt', t('Prompts')],
                  ['todo', t('To-do lists')],
                ] as const
              ).map(([value, label]) => (
                <Chip key={label} label={label ?? ''} on={kind === value} onClick={() => setKind(value)} />
              ))}
            </Flex>
          )}
          {notes.length === 0 ? (
            <Text c="chatbox-tertiary" size="sm" ta="center" py="xl">
              {t(
                'No notes yet. Select a passage in an answer and press "Save to notes", or use the menu of a message.'
              )}
            </Text>
          ) : shown.length === 0 ? (
            <Text c="chatbox-tertiary" size="sm" ta="center" py="xl">
              {t('No note matches.')}
            </Text>
          ) : (
            shown.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                sourceExists={!!note.source && chatIds.has(note.source.sessionId)}
                onOpenSource={() =>
                  note.source &&
                  void navigate({ to: '/session/$sessionId', params: { sessionId: note.source.sessionId } })
                }
                onStartChat={() => startChat(note.text)}
                onCopy={() => {
                  copyToClipboard(note.text)
                  toastActions.add(t('copied to clipboard'), 2000)
                }}
                onSaveFile={() => void saveFile(note.text)}
                onEdit={() => setEditing(note.id)}
                ai={ai}
                onAddTags={(tags) => void update(note.id, appendTags(note.text, tags))}
                onUsePrompt={() => {
                  setQuote(promptText(note.text))
                  void navigate({ to: '/' })
                }}
                onToggleTask={(line) => {
                  const next = toggleTaskLine(note.text, line)
                  if (next !== null) void update(note.id, next)
                }}
                onDelete={() => void remove(note.id)}
              />
            ))
          )}
        </Stack>
      </div>
    </Page>
  )
}
