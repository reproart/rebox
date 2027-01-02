import { ActionIcon, Button, Flex, Loader, ScrollArea, Text, TextInput, Tooltip } from '@mantine/core'
import type { TagSuggestion } from '@shared/note-ai'
import { linkedNoteAt, linkNoteNames } from '@shared/note-links'
import type { FolderNote, RelatedNotes } from '@shared/notes-folder'
import { withoutTrailingTagLine } from '@shared/tags'
import {
  IconArrowLeft,
  IconCopy,
  IconExternalLink,
  IconFolderSearch,
  IconMaximize,
  IconMessagePlus,
  IconPencil,
  IconPencilCog,
  IconTags,
  IconTrash,
  IconX,
} from '@tabler/icons-react'
import { type Ref, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { useViewPaging } from '@/hooks/useViewPaging'
import type { NoteAiApi } from '@/packages/note-ai/useNoteAi'
import { useUIStore } from '@/stores/uiStore'
import { readerShortcutLabel } from './DocumentReader'
import { NoteRelations } from './NoteRelations'
import { NoteText } from './NoteText'
import { TagSuggestions } from './TagSuggestions'

function PaneIcon(props: { icon: typeof IconCopy; label: string; onClick: () => void; color?: string }) {
  return (
    <Tooltip label={props.label} withArrow openDelay={400}>
      <ActionIcon
        variant="subtle"
        color={props.color ?? 'chatbox-tertiary'}
        size="md"
        aria-label={props.label}
        onClick={props.onClick}
      >
        <ScalableIcon icon={props.icon} size={16} />
      </ActionIcon>
    </Tooltip>
  )
}

/**
 * The note of the folder that is open beside the list: its name, what can be done with the file (open it in the notes
 * app, copy the text, show it in the folder) and with the note (ask about it, tags, rename, edit, delete), its tags,
 * and its text drawn as Markdown, all of it; under the text, the notes linked with it and those like it.
 */
export function FolderNotePane(props: {
  note: FolderNote
  /** the whole text; null while it is being read */
  text: string | null
  ai?: NoteAiApi
  /** the notes linked with this one and like it; null until they are known */
  related: RelatedNotes | null
  /** opens another note from a link; its id is enough */
  onOpenNote: (id: string) => void
  onLink: (note: FolderNote) => Promise<void>
  /** to the note a link was followed from; undefined when this one was chosen in the list */
  onBack?: () => void
  /** the scrolled element of the text, so that the reading mode can start where the page is, and give the place back */
  viewportRef?: Ref<HTMLDivElement>
  /** the reading mode (see DocumentReader) */
  onRead: () => void
  onClose: () => void
  onOpen: () => void
  onReveal: () => void
  onCopy: () => void
  onStartChat: () => void
  onEdit: () => void
  onDelete: () => void
  onRename: (name: string) => void
  onAddTags: (tags: string[]) => void
  /** ticks or clears the box on this line of the text */
  onToggleTask: (line: number) => void
}) {
  const { note } = props
  const { t } = useTranslation()
  const tagFilter = useUIStore((s) => s.tagFilter)
  const toggleTag = useUIStore((s) => s.toggleTagFilter)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [suggestions, setSuggestions] = useState<TagSuggestion[] | null>(null)
  const [finding, setFinding] = useState(false)
  const [findError, setFindError] = useState<string | null>(null)

  const findTags = async () => {
    if (!props.ai || finding || props.text === null) return
    setFinding(true)
    setFindError(null)
    try {
      setSuggestions(await props.ai.suggestTags(props.text))
    } catch (e) {
      setFindError(e instanceof Error ? e.message : String(e))
    } finally {
      setFinding(false)
    }
  }

  const names = props.related?.names.map((n) => n.name) ?? []

  // the column of the text, as in the chats and the app's notes: narrow or the whole pane, as the user chose
  const widthFull = useUIStore((s) => s.widthFull)
  const columnClass = widthFull ? 'w-full' : 'max-w-narrow mx-auto w-full'
  // a click beside the column turns the page (the arrows are the list's page's: see FolderNotes)
  const column = useRef<HTMLDivElement>(null)
  const paging = useViewPaging({
    scroller: () => column.current?.closest<HTMLElement>('.mantine-ScrollArea-viewport') ?? null,
    column: () => column.current,
    keys: false,
  })

  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="folder-note-pane">
      <Flex align="center" gap="xs" px="md" py={10} wrap="wrap" className="flex-shrink-0">
        {props.onBack && <PaneIcon icon={IconArrowLeft} label={t('To the previous note')} onClick={props.onBack} />}
        {renaming !== null ? (
          <TextInput
            size="xs"
            autoFocus
            flex={1}
            miw={160}
            value={renaming}
            aria-label={t('Name of the note') ?? 'Name of the note'}
            onChange={(e) => setRenaming(e.currentTarget.value)}
            onBlur={() => setRenaming(null)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                props.onRename(renaming)
                setRenaming(null)
              }
              if (e.key === 'Escape') setRenaming(null)
            }}
          />
        ) : (
          // a double click on the name opens the reading mode, as one on a chat's title shows the sidebar
          <Text
            fw={600}
            size="sm"
            flex={1}
            miw={120}
            truncate
            title={note.id}
            className="select-none"
            onDoubleClick={props.onRead}
          >
            {note.name}
          </Text>
        )}
        <Button
          size="compact-xs"
          variant="light"
          leftSection={<ScalableIcon icon={IconExternalLink} size={13} />}
          onClick={props.onOpen}
        >
          {t('Open in the notes app')}
        </Button>
        <Button
          size="compact-xs"
          variant="subtle"
          color="gray"
          leftSection={<ScalableIcon icon={IconCopy} size={13} />}
          onClick={props.onCopy}
        >
          {t('Copy text')}
        </Button>
        <Button
          size="compact-xs"
          variant="subtle"
          color="gray"
          leftSection={<ScalableIcon icon={IconFolderSearch} size={13} />}
          onClick={props.onReveal}
        >
          {t('Reveal')}
        </Button>
        <PaneIcon
          icon={IconMaximize}
          label={`${t('Reading mode')} · ${readerShortcutLabel()}`}
          onClick={props.onRead}
        />
        <PaneIcon icon={IconX} label={t('Close')} onClick={props.onClose} />
      </Flex>
      <Flex align="center" gap={2} px="md" pb={6} wrap="wrap" className="flex-shrink-0">
        <Text size="xs" c="chatbox-tertiary" mr="xs">
          {note.folder ? `${note.folder} / ` : ''}
          {new Date(note.mtimeMs).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
        </Text>
        {confirmDelete ? (
          <>
            <Text size="xs" c="red" mr={4}>
              {t('Move this note to the trash?')}
            </Text>
            <Button size="compact-xs" color="red" variant="light" onClick={props.onDelete}>
              {t('Delete')}
            </Button>
            <Button size="compact-xs" variant="subtle" onClick={() => setConfirmDelete(false)}>
              {t('cancel')}
            </Button>
          </>
        ) : (
          <>
            <PaneIcon icon={IconMessagePlus} label={t('Start a chat with this')} onClick={props.onStartChat} />
            {props.ai?.modelName && (
              <PaneIcon
                icon={IconTags}
                label={finding ? t('Looking for tags…') : t('Suggest tags')}
                onClick={() => void findTags()}
              />
            )}
            <PaneIcon icon={IconPencilCog} label={t('Rename')} onClick={() => setRenaming(note.name)} />
            <PaneIcon icon={IconPencil} label={t('Edit')} onClick={props.onEdit} />
            <PaneIcon icon={IconTrash} label={t('Delete')} color="red" onClick={() => setConfirmDelete(true)} />
          </>
        )}
      </Flex>
      <ScrollArea className="min-h-0 flex-1" type="auto" viewportRef={props.viewportRef}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: a click on the empty field turns the page */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: the arrows do the same from the keyboard */}
        <div className="min-h-full" {...paging}>
          <div ref={column} className={`px-4 pb-6 ${columnClass}`}>
            {note.tags.length > 0 && (
              <Flex gap={8} wrap="wrap" mb="xs">
                {note.tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className={`text-xs cursor-pointer bg-transparent border-0 p-0 hover:underline ${tagFilter.includes(tag) ? 'text-[var(--chatbox-tint-brand)] font-medium' : 'text-chatbox-tint-tertiary'}`}
                    onClick={() => toggleTag(tag)}
                  >
                    #{tag}
                  </button>
                ))}
              </Flex>
            )}
            {(suggestions || findError) && (
              <div className="mb-3">
                {findError && (
                  <Text size="xs" c="red">
                    {findError}
                  </Text>
                )}
                {suggestions && (
                  <TagSuggestions
                    suggestions={suggestions}
                    onAdd={(tags) => {
                      props.onAddTags(tags)
                      setSuggestions(null)
                    }}
                    onCancel={() => setSuggestions(null)}
                  />
                )}
              </div>
            )}
            {props.text === null ? (
              <Flex align="center" gap="xs" py="md">
                <Loader size="xs" />
                <Text size="xs" c="chatbox-tertiary">
                  {t('Reading the note…')}
                </Text>
              </Flex>
            ) : (
              // a line of tags at the end of the text is shown once, as the tags above
              <NoteText
                id={`file-${note.id}`}
                text={linkNoteNames(withoutTrailingTagLine(props.text), names)}
                onToggleTask={props.onToggleTask}
                onInternalLink={(href) => {
                  const to = props.related?.names[linkedNoteAt(href)]
                  if (to) props.onOpenNote(to.id)
                }}
              />
            )}
            {props.text !== null && props.related && (
              <NoteRelations
                related={props.related}
                onOpen={(other) => props.onOpenNote(other.id)}
                onLink={props.onLink}
              />
            )}
          </div>
        </div>
      </ScrollArea>
    </div>
  )
}
