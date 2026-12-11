import { Button, Flex, Paper, Text, Textarea } from '@mantine/core'
import { displayName, tokenizeName } from '@shared/tags'
import type { Note } from '@shared/notes'
import {
  IconCopy,
  IconDeviceFloppy,
  IconEdit,
  IconExternalLink,
  IconFileDownload,
  IconMessagePlus,
  IconTrash,
} from '@tabler/icons-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KnownImagesProvider } from '@/components/AnswerImage'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import Markdown, { BlockCodeCollapsedStateProvider } from '@/components/Markdown'
import { useUIStore } from '@/stores/uiStore'

/** No picture address is known to a note: one from the web is shown as its caption, as in any text that came from a model */
const knownNothing = () => new Set<string>()

export interface NoteCardProps {
  note: Note
  /** the chat the note came from is still there */
  sourceExists: boolean
  onOpenSource: () => void
  onStartChat: () => void
  onCopy: () => void
  onSaveFile: () => void
  onEdit: (text: string) => void
  onDelete: () => void
}

/** A saved passage, with what can be done with it under it */
export function NoteCard(props: NoteCardProps) {
  const { note } = props
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(note.text)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const tagFilter = useUIStore((s) => s.tagFilter)
  const toggleTag = useUIStore((s) => s.toggleTagFilter)
  const tags = tokenizeName(note.text).filter((x) => x.type === 'tag')
  const date = new Date(note.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

  const startEdit = () => {
    setDraft(note.text)
    setEditing(true)
  }
  const save = () => {
    if (draft.trim()) props.onEdit(draft)
    setEditing(false)
  }

  return (
    <Paper withBorder radius="md" p="sm" data-testid="note-card">
      <Flex justify="space-between" align="center" gap="xs" mb={6}>
        <Text size="xs" c="chatbox-tertiary">
          {date}
        </Text>
        {note.source &&
          (props.sourceExists ? (
            <Button
              size="compact-xs"
              variant="subtle"
              leftSection={<ScalableIcon icon={IconExternalLink} size={12} />}
              onClick={props.onOpenSource}
              title={t('Open the chat this note came from') ?? undefined}
            >
              {displayName(note.source.sessionName) || t('Chat')}
            </Button>
          ) : (
            <Text size="xs" c="chatbox-tertiary" title={t('That chat has been deleted') ?? undefined}>
              {displayName(note.source.sessionName)}
            </Text>
          ))}
      </Flex>

      {editing ? (
        <Textarea
          autosize
          minRows={3}
          maxRows={16}
          value={draft}
          onChange={(e) => setDraft(e.currentTarget.value)}
          aria-label={t('Note') ?? 'Note'}
        />
      ) : (
        <KnownImagesProvider known={knownNothing}>
          <BlockCodeCollapsedStateProvider>
            <div className="msg-content break-words">
              <Markdown uniqueId={`note-${note.id}`}>{note.text}</Markdown>
            </div>
          </BlockCodeCollapsedStateProvider>
        </KnownImagesProvider>
      )}

      {!editing && tags.length > 0 && (
        <Flex gap={6} wrap="wrap" mt={6}>
          {tags.map((tag, i) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: the same tag can stand twice in a text
              key={i}
              type="button"
              className={`text-xs cursor-pointer bg-transparent border-0 p-0 hover:underline ${tagFilter.includes(tag.type === 'tag' ? tag.tag : '') ? 'text-[var(--chatbox-tint-brand)] font-medium' : 'text-chatbox-tint-tertiary'}`}
              onClick={() => tag.type === 'tag' && toggleTag(tag.tag)}
            >
              {tag.value}
            </button>
          ))}
        </Flex>
      )}

      <Flex gap={2} wrap="wrap" mt="xs" align="center">
        {editing ? (
          <>
            <Button
              size="compact-xs"
              variant="light"
              leftSection={<ScalableIcon icon={IconDeviceFloppy} size={14} />}
              onClick={save}
              disabled={!draft.trim()}
            >
              {t('Save')}
            </Button>
            <Button size="compact-xs" variant="subtle" onClick={() => setEditing(false)}>
              {t('cancel')}
            </Button>
          </>
        ) : confirmDelete ? (
          <>
            <Text size="xs" c="red" mr={4}>
              {t('Delete this note?')}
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
            <Button
              size="compact-xs"
              variant="subtle"
              leftSection={<ScalableIcon icon={IconCopy} size={14} />}
              onClick={props.onCopy}
            >
              {t('Copy')}
            </Button>
            <Button
              size="compact-xs"
              variant="subtle"
              leftSection={<ScalableIcon icon={IconMessagePlus} size={14} />}
              onClick={props.onStartChat}
            >
              {t('Start a chat with this')}
            </Button>
            <Button
              size="compact-xs"
              variant="subtle"
              leftSection={<ScalableIcon icon={IconFileDownload} size={14} />}
              onClick={props.onSaveFile}
            >
              {t('Save as file')}
            </Button>
            <Button
              size="compact-xs"
              variant="subtle"
              leftSection={<ScalableIcon icon={IconEdit} size={14} />}
              onClick={startEdit}
            >
              {t('Edit')}
            </Button>
            <Button
              size="compact-xs"
              variant="subtle"
              color="red"
              leftSection={<ScalableIcon icon={IconTrash} size={14} />}
              onClick={() => setConfirmDelete(true)}
            >
              {t('Delete')}
            </Button>
          </>
        )}
      </Flex>
    </Paper>
  )
}
