import { ActionIcon, Button, Flex, Text, Tooltip } from '@mantine/core'
import { countTasks, fragmentKind } from '@shared/fragments'
import type { TagSuggestion } from '@shared/note-ai'
import { displayName, tokenizeName, withoutTrailingTagLine } from '@shared/tags'
import type { Note } from '@shared/notes'
import {
  IconChevronDown,
  IconChevronUp,
  IconCopy,
  IconEdit,
  IconExternalLink,
  IconFileDownload,
  IconMessagePlus,
  IconTags,
  IconTrash,
} from '@tabler/icons-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import type { NoteAiApi } from '@/packages/note-ai/useNoteAi'
import { useUIStore } from '@/stores/uiStore'
import { isEmptyArea } from './empty-area'
import { NoteText } from './NoteText'
import { TagSuggestions } from './TagSuggestions'

/** A note taller than this (about eight lines) is shown cut, with an arrow to unfold it */
export const COLLAPSED_PX = 216
/** ...unless it is only a little taller: cutting a few lines is not worth a button */
const COLLAPSE_SLACK_PX = 32

/** The notes opened in full, kept while the app is open (the list is drawn again when the page is left and entered) */
const openedNotes = new Set<string>()

/** A note's action: the icon alone, named for a screen reader and by a hint on hover */
function NoteAction(props: { icon: typeof IconCopy; label: string; onClick: () => void; color?: string }) {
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

export interface NoteCardProps {
  note: Note
  /** the chat the note came from is still there */
  sourceExists: boolean
  onOpenSource: () => void
  onStartChat: () => void
  onCopy: () => void
  onSaveFile: () => void
  /** the editor opens for this note */
  onEdit: () => void
  onDelete: () => void
  /** the model, for tag suggestions; without it the card has no such button */
  ai?: NoteAiApi
  /** the tags the user chose from the suggestions: put them at the end of the note */
  onAddTags?: (tags: string[]) => void
  /** ticks or clears the box on this line of the text */
  onToggleTask?: (line: number) => void
  /** for a prompt: its text goes into the input of a new chat */
  onUsePrompt?: () => void
}

/** A saved passage, with what can be done with it under it */
export function NoteCard(props: NoteCardProps) {
  const { note } = props
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(openedNotes.has(note.id))
  const [tall, setTall] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [suggestions, setSuggestions] = useState<TagSuggestion[] | null>(null)
  const [finding, setFinding] = useState(false)
  const [findError, setFindError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const tagFilter = useUIStore((s) => s.tagFilter)
  const toggleTag = useUIStore((s) => s.toggleTagFilter)
  // a tag written several times in a text is shown once
  const tags = tokenizeName(note.text)
    .filter((x) => x.type === 'tag')
    .filter((x, i, all) => all.findIndex((y) => y.type === 'tag' && x.type === 'tag' && y.tag === x.tag) === i)
  const date = new Date(note.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

  // whether the text is taller than the cut: measured after it is drawn, and again when its size changes (a picture loads)
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again when the text changes
  useLayoutEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const measure = () => setTall(el.scrollHeight > COLLAPSED_PX + COLLAPSE_SLACK_PX)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [note.text])
  const findTags = async () => {
    if (!props.ai || finding) return
    setFinding(true)
    setFindError(null)
    try {
      setSuggestions(await props.ai.suggestTags(note.text))
    } catch (e) {
      setFindError(e instanceof Error ? e.message : String(e))
    } finally {
      setFinding(false)
    }
  }
  // a line of tags at the end of the text is shown once, as the buttons under it
  const shownText = withoutTrailingTagLine(note.text)
  const cut = tall && !expanded
  const kind = fragmentKind(note.text)
  const tasks = countTasks(note.text)
  const toggleExpanded = () => {
    if (expanded) openedNotes.delete(note.id)
    else openedNotes.add(note.id)
    setExpanded(!expanded)
  }

  return (
    <div
      className="border-0 border-b border-solid border-chatbox-border-primary py-4 last:border-b-0"
      data-testid="note-card"
      // a double click on an empty place (not on text, which selects a word) folds or unfolds a long note
      onDoubleClick={(e) => {
        if (!tall || !isEmptyArea(e.target as Element, e.clientX, e.clientY)) return
        window.getSelection()?.removeAllRanges()
        toggleExpanded()
      }}
    >
      <Flex justify="space-between" align="center" gap="xs" mb={6}>
        <Text size="xs" c="chatbox-tertiary">
          {date}
          {kind === 'prompt' && ` · ${t('A prompt')}`}
          {kind === 'todo' && ` · ${t('Done: {{done}} of {{total}}', { done: tasks.done, total: tasks.total })}`}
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

      <div className="relative">
        <div
          ref={bodyRef}
          style={cut ? { maxHeight: COLLAPSED_PX, overflow: 'hidden' } : undefined}
          data-testid="note-body"
          data-cut={cut ? 'true' : undefined}
        >
          <NoteText id={note.id} text={shownText} onToggleTask={props.onToggleTask} />
        </div>
        {cut && (
          <div
            aria-hidden
            // the folded end of a note unfolds it with a click (the arrow in the row below does too)
            onClick={toggleExpanded}
            className="absolute inset-x-0 bottom-0 h-12 cursor-pointer"
            style={{
              background: 'linear-gradient(to bottom, transparent, var(--rebox-canvas, var(--mantine-color-body)))',
            }}
          />
        )}
      </div>

      {tags.length > 0 && (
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

      {(suggestions || findError) && (
        <div className="mt-2">
          {findError && (
            <Text size="xs" c="red" data-testid="find-tags-error">
              {findError}
            </Text>
          )}
          {suggestions && (
            <TagSuggestions
              suggestions={suggestions}
              onAdd={(tags) => {
                props.onAddTags?.(tags)
                setSuggestions(null)
              }}
              onCancel={() => setSuggestions(null)}
            />
          )}
        </div>
      )}

      <Flex gap={2} wrap="wrap" mt="xs" align="center">
        {confirmDelete ? (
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
            {/* a long note: the arrow folds and unfolds it, first in the row (a double click on an empty place does too) */}
            {tall && (
              <NoteAction
                icon={expanded ? IconChevronUp : IconChevronDown}
                label={expanded ? t('Show less') : t('Show more')}
                onClick={toggleExpanded}
              />
            )}
            <NoteAction icon={IconCopy} label={t('Copy')} onClick={props.onCopy} />
            {kind === 'prompt' && props.onUsePrompt ? (
              <NoteAction icon={IconMessagePlus} label={t('Put it into a new chat')} onClick={props.onUsePrompt} />
            ) : (
              <NoteAction icon={IconMessagePlus} label={t('Start a chat with this')} onClick={props.onStartChat} />
            )}
            <NoteAction icon={IconFileDownload} label={t('Save as file')} onClick={props.onSaveFile} />
            {props.ai?.modelName && (
              <NoteAction
                icon={IconTags}
                label={finding ? t('Looking for tags…') : t('Suggest tags')}
                onClick={() => void findTags()}
              />
            )}
            <NoteAction icon={IconEdit} label={t('Edit')} onClick={props.onEdit} />
            <NoteAction icon={IconTrash} label={t('Delete')} color="red" onClick={() => setConfirmDelete(true)} />
          </>
        )}
      </Flex>
    </div>
  )
}
