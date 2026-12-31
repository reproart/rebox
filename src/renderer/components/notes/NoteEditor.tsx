import { ActionIcon, Button, Flex, Text, Tooltip } from '@mantine/core'
import { appendTags } from '@shared/note-ai'
import {
  type EditState,
  insertCodeBlock,
  insertLink,
  insertTable,
  setHeading,
  toggleLinePrefix,
  wordCount,
  wrapSelection,
} from '@shared/markdown-edit'
import {
  IconBold,
  IconCode,
  IconDeviceFloppy,
  IconH1,
  IconH2,
  IconH3,
  IconH4,
  IconItalic,
  IconLayoutColumns,
  IconLink,
  IconList,
  IconListCheck,
  IconListNumbers,
  IconQuote,
  IconSourceCode,
  IconSparkles,
  IconStrikethrough,
  IconTable,
  IconWand,
} from '@tabler/icons-react'
import { IconArrowsVertical } from '@tabler/icons-react'
import type { FormatWarning } from '@shared/note-autoformat'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import type { NoteAiApi } from '@/packages/note-ai/useNoteAi'
import { autoformatText } from '@/packages/note-ai/autoformat'
import { useUIStore } from '@/stores/uiStore'
import { FormatBar, FormatReview } from './FormatReview'
import { NoteAiPanel, type NoteAiSource } from './NoteAiPanel'
import { useScrollSync } from './note-scroll-sync'
import { NoteText } from './NoteText'

/**
 * Puts `next` into the text field the way typing would, so that Cmd+Z undoes it; where the browser does not allow
 * that, the text is set directly. The selection is put back afterwards.
 */
export function applyEdit(
  el: HTMLTextAreaElement,
  next: EditState,
  setDraft: (text: string) => void,
  exec: (command: string, value?: string) => boolean = (c, v) => document.execCommand?.(c, false, v) ?? false
) {
  const old = el.value
  let from = 0
  while (from < old.length && from < next.text.length && old[from] === next.text[from]) from++
  let oldEnd = old.length
  let newEnd = next.text.length
  while (oldEnd > from && newEnd > from && old[oldEnd - 1] === next.text[newEnd - 1]) {
    oldEnd--
    newEnd--
  }
  el.focus()
  el.setSelectionRange(from, oldEnd)
  const inserted = next.text.slice(from, newEnd)
  let done = false
  try {
    done = inserted === '' ? (oldEnd > from ? exec('delete') : true) : exec('insertText', inserted)
  } catch {
    done = false
  }
  if (!done || el.value !== next.text) setDraft(next.text)
  const place = () => el.setSelectionRange(next.start, next.end)
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(place)
  else place()
}

function ToolButton(props: { icon: typeof IconBold; label: string; hint?: string; onClick: () => void }) {
  return (
    <Tooltip label={props.hint ? `${props.label} (${props.hint})` : props.label} withArrow openDelay={400}>
      <ActionIcon variant="subtle" color="chatbox-tertiary" size="md" aria-label={props.label} onClick={props.onClick}>
        <ScalableIcon icon={props.icon} size={16} />
      </ActionIcon>
    </Tooltip>
  )
}

const Sep = () => <span className="mx-1 h-4 w-px bg-chatbox-border-primary" aria-hidden />

/**
 * The editor of a note, over the whole right pane: a toolbar of Markdown edits, the text, an optional preview beside it,
 * the number of words. Ctrl/Cmd+S saves, Escape leaves (asking first when there is something to lose).
 */
export function NoteEditor(props: {
  /** the text the editor opens with ('' for a new note) */
  initial: string
  /** what the note is: its date and the chat it came from, or "New note" */
  title: ReactNode
  /** next to the buttons: what else the editor offers */
  extra?: ReactNode
  /** the model's commands and tags; without it the editor has no AI button */
  ai?: NoteAiApi
  onSave: (text: string) => void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const isSmallScreen = useIsSmallScreen()
  const [draft, setDraft] = useState(props.initial)
  const [preview, setPreview] = useState(!isSmallScreen)
  const [confirming, setConfirming] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const blockLines = useRef<number[]>([])
  const scrollSync = useUIStore((s) => s.noteScrollSync)
  const setScrollSync = useUIStore((s) => s.setNoteScrollSync)
  /** the model formatting the text: running, waiting for a yes (with what it made), or a word about it */
  const [format, setFormat] = useState<
    | { phase: 'running'; part: number; parts: number }
    | { phase: 'review'; source: NoteAiSource; result: string; warnings: FormatWarning[] }
    | { phase: 'info' | 'error'; message: string }
    | null
  >(null)
  const formatAbort = useRef<AbortController | null>(null)
  const dirty = draft !== props.initial
  const canSave = draft.trim() !== '' && dirty

  const run = (edit: (s: EditState) => EditState) => {
    const el = ref.current
    if (!el) return
    applyEdit(el, edit({ text: el.value, start: el.selectionStart, end: el.selectionEnd }), setDraft)
  }
  const bold = () => run((s) => wrapSelection(s, '**', t('bold') ?? 'bold'))
  const italic = () => run((s) => wrapSelection(s, '*', t('italic') ?? 'italic'))
  const link = () => run(insertLink)
  const leave = () => (dirty ? setConfirming(true) : props.onCancel())
  // leaving the editor stops what the model is writing
  useEffect(() => () => formatAbort.current?.abort(), [])
  const save = () => {
    if (canSave) props.onSave(draft)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.metaKey || e.ctrlKey
    if (e.key === 'Escape') {
      e.preventDefault()
      leave()
    } else if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault()
      save()
    } else if (mod && !e.shiftKey && e.key.toLowerCase() === 'b') {
      e.preventDefault()
      bold()
    } else if (mod && !e.shiftKey && e.key.toLowerCase() === 'i') {
      e.preventDefault()
      italic()
    } else if (mod && !e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      link()
    }
  }

  const getSource = (): NoteAiSource => {
    const el = ref.current
    const value = el?.value ?? draft
    const start = el?.selectionStart ?? 0
    const end = el?.selectionEnd ?? 0
    return start !== end
      ? { text: value.slice(start, end), start, end, scope: 'selection' }
      : { text: value, start: 0, end: value.length, scope: 'note' }
  }
  /** the text the command was run on is still where it was */
  const stillThere = (source: NoteAiSource) =>
    !!ref.current && ref.current.value.slice(source.start, source.end) === source.text
  const replaceWith = (source: NoteAiSource, result: string) => {
    const el = ref.current
    if (!el || !stillThere(source)) return false
    const v = el.value
    applyEdit(
      el,
      {
        text: v.slice(0, source.start) + result + v.slice(source.end),
        start: source.start,
        end: source.start + result.length,
      },
      setDraft
    )
    return true
  }
  const insertBelow = (source: NoteAiSource, result: string) => {
    const el = ref.current
    if (!el || !stillThere(source)) return false
    const v = el.value
    const at = source.end
    const added = `\n\n${result}`
    applyEdit(el, { text: v.slice(0, at) + added + v.slice(at), start: at + 2, end: at + added.length }, setDraft)
    return true
  }
  const addTags = (tags: string[]) => {
    const el = ref.current
    if (!el) return
    const next = appendTags(el.value, tags)
    applyEdit(el, { text: next, start: next.length, end: next.length }, setDraft)
  }

  const words = wordCount(draft)
  const reviewing = format?.phase === 'review'
  const locked = format?.phase === 'running' || reviewing

  // the preview follows the text (and the other way round), except while the changes of a formatting are shown
  useScrollSync({
    enabled: preview && scrollSync && !reviewing,
    editor: ref,
    preview: previewRef,
    blockLines,
    text: draft,
  })

  const startFormat = async () => {
    if (!props.ai?.modelName || locked) return
    const source = getSource()
    if (!source.text.trim()) {
      setFormat({ phase: 'info', message: t('There is no text to work on.') })
      return
    }
    formatAbort.current = new AbortController()
    setFormat({ phase: 'running', part: 1, parts: 1 })
    try {
      const { result, warnings } = await autoformatText(source.text, props.ai.ask, {
        signal: formatAbort.current.signal,
        scope: source.scope,
        onProgress: (part, parts) => setFormat({ phase: 'running', part, parts }),
      })
      setFormat(
        result === source.text && warnings.length === 0
          ? { phase: 'info', message: t('Nothing to change: the text is already in order.') }
          : { phase: 'review', source, result, warnings }
      )
    } catch (e) {
      if (formatAbort.current?.signal.aborted) {
        setFormat(null)
        return
      }
      setFormat({ phase: 'error', message: e instanceof Error ? e.message : String(e) })
    }
  }
  const stopFormat = () => {
    formatAbort.current?.abort()
    setFormat(null)
  }
  const acceptFormat = () => {
    if (format?.phase !== 'review') return
    // typing is not allowed while the changes are looked at, and an edit that is refused would not be undoable
    if (ref.current) ref.current.readOnly = false
    if (replaceWith(format.source, format.result)) setFormat(null)
    else setFormat({ phase: 'error', message: t('The text has changed since the command was run. Run it again.') })
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="note-editor">
      <Flex align="center" gap="xs" px="md" py={8} className="flex-none">
        <div className="min-w-0 flex-1">{props.title}</div>
        {props.extra}
        {props.ai && (
          <Tooltip label={t('Commands for the model')} withArrow openDelay={400}>
            <ActionIcon
              variant={aiOpen ? 'light' : 'subtle'}
              color={aiOpen ? undefined : 'chatbox-tertiary'}
              size="md"
              aria-label={t('Commands for the model') ?? 'Commands for the model'}
              aria-pressed={aiOpen}
              onClick={() => setAiOpen((o) => !o)}
            >
              <ScalableIcon icon={IconSparkles} size={16} />
            </ActionIcon>
          </Tooltip>
        )}
        <Tooltip label={t('Preview')} withArrow openDelay={400}>
          <ActionIcon
            variant={preview ? 'light' : 'subtle'}
            color={preview ? undefined : 'chatbox-tertiary'}
            size="md"
            aria-label={t('Preview') ?? 'Preview'}
            aria-pressed={preview}
            onClick={() => setPreview((p) => !p)}
          >
            <ScalableIcon icon={IconLayoutColumns} size={16} />
          </ActionIcon>
        </Tooltip>
        {preview && (
          <Tooltip label={t('Scroll the preview with the text')} withArrow openDelay={400}>
            <ActionIcon
              variant={scrollSync ? 'light' : 'subtle'}
              color={scrollSync ? undefined : 'chatbox-tertiary'}
              size="md"
              aria-label={t('Scroll the preview with the text') ?? 'Scroll the preview with the text'}
              aria-pressed={scrollSync}
              onClick={() => setScrollSync(!scrollSync)}
            >
              <ScalableIcon icon={IconArrowsVertical} size={16} />
            </ActionIcon>
          </Tooltip>
        )}
        <Button
          size="compact-sm"
          variant="light"
          leftSection={<ScalableIcon icon={IconDeviceFloppy} size={14} />}
          disabled={!canSave}
          onClick={save}
        >
          {t('Save')}
        </Button>
        <Button size="compact-sm" variant="subtle" onClick={leave}>
          {t('cancel')}
        </Button>
      </Flex>

      {confirming && (
        <Flex align="center" gap="xs" px="md" pb={6} className="flex-none">
          <Text size="sm" c="red">
            {t('Discard the changes?')}
          </Text>
          <Button size="compact-xs" color="red" variant="light" onClick={props.onCancel}>
            {t('Discard')}
          </Button>
          <Button size="compact-xs" variant="subtle" onClick={() => setConfirming(false)}>
            {t('Keep editing')}
          </Button>
        </Flex>
      )}

      <Flex
        align="center"
        gap={2}
        px="md"
        py={4}
        wrap="wrap"
        className="flex-none border-0 border-y border-solid border-chatbox-border-primary"
        role="toolbar"
        aria-label={t('Markdown tools') ?? 'Markdown tools'}
      >
        <ToolButton icon={IconH1} label={t('Heading 1')} onClick={() => run((s) => setHeading(s, 1))} />
        <ToolButton icon={IconH2} label={t('Heading 2')} onClick={() => run((s) => setHeading(s, 2))} />
        <ToolButton icon={IconH3} label={t('Heading 3')} onClick={() => run((s) => setHeading(s, 3))} />
        <ToolButton icon={IconH4} label={t('Heading 4')} onClick={() => run((s) => setHeading(s, 4))} />
        <ToolButton icon={IconList} label={t('List')} onClick={() => run((s) => toggleLinePrefix(s, '- '))} />
        <ToolButton
          icon={IconListNumbers}
          label={t('Numbered list')}
          onClick={() => run((s) => toggleLinePrefix(s, '1. '))}
        />
        <ToolButton
          icon={IconListCheck}
          label={t('To-do list')}
          onClick={() => run((s) => toggleLinePrefix(s, '- [ ] '))}
        />
        <ToolButton icon={IconQuote} label={t('Quote')} onClick={() => run((s) => toggleLinePrefix(s, '> '))} />
        <Sep />
        <ToolButton icon={IconBold} label={t('Bold')} hint="Ctrl/⌘B" onClick={bold} />
        <ToolButton icon={IconItalic} label={t('Italic')} hint="Ctrl/⌘I" onClick={italic} />
        <ToolButton
          icon={IconStrikethrough}
          label={t('Strikethrough')}
          onClick={() => run((s) => wrapSelection(s, '~~', t('text') ?? 'text'))}
        />
        <ToolButton
          icon={IconCode}
          label={t('Code')}
          onClick={() => run((s) => wrapSelection(s, '`', t('code') ?? 'code'))}
        />
        <Sep />
        <ToolButton icon={IconLink} label={t('Link')} hint="Ctrl/⌘K" onClick={link} />
        <ToolButton icon={IconTable} label={t('Table')} onClick={() => run(insertTable)} />
        <ToolButton icon={IconSourceCode} label={t('Block of code')} onClick={() => run(insertCodeBlock)} />
        <Sep />
        <Tooltip
          label={
            props.ai?.modelName
              ? t(
                  'Auto-format: the model fixes mistakes and lays the text out as Markdown (the selection, or the whole note). You see the changes before anything is replaced.'
                )
              : t('Auto-format needs a model: choose a default chat model first.')
          }
          withArrow
          multiline
          w={280}
          openDelay={400}
        >
          <ActionIcon
            variant={locked ? 'light' : 'subtle'}
            color={locked ? undefined : 'chatbox-tertiary'}
            size="md"
            disabled={!props.ai?.modelName || locked}
            aria-label={t('Auto-format') ?? 'Auto-format'}
            data-testid="autoformat"
            onClick={() => void startFormat()}
          >
            <ScalableIcon icon={IconWand} size={16} />
          </ActionIcon>
        </Tooltip>
        <div className="flex-1" />
        <Text size="xs" c="chatbox-tertiary" mr={4} data-testid="note-words">
          {t('{{count}} words', { count: words })}
        </Text>
      </Flex>

      {props.ai && aiOpen && (
        <div className="max-h-[50%] flex-none overflow-y-auto">
          <NoteAiPanel
            ai={props.ai}
            getSource={getSource}
            onReplace={replaceWith}
            onInsertBelow={insertBelow}
            onAddTags={addTags}
            getNoteText={() => ref.current?.value ?? draft}
          />
        </div>
      )}

      {format && (
        <FormatBar
          state={format.phase === 'review' ? { phase: 'review', warnings: format.warnings } : format}
          onStop={stopFormat}
          onAccept={acceptFormat}
          onDiscard={() => setFormat(null)}
        />
      )}

      <div className="flex min-h-0 flex-1">
        <textarea
          ref={ref}
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={onKeyDown}
          placeholder={t('Write a note. Markdown and #tags work here.') ?? ''}
          aria-label={t('Note') ?? 'Note'}
          spellCheck
          readOnly={locked}
          className="h-full min-w-0 flex-1 resize-none border-0 bg-transparent p-4 text-[15px] leading-relaxed outline-none"
          style={{ color: 'inherit', fontFamily: 'inherit' }}
        />
        {reviewing && format.phase === 'review' ? (
          <FormatReview before={format.source.text} after={format.result} />
        ) : (
          preview && (
            <div
              ref={previewRef}
              className="min-w-0 flex-1 overflow-y-auto border-0 border-l border-solid border-chatbox-border-primary p-4"
              data-testid="note-preview"
            >
              <NoteText
                id="preview"
                text={draft}
                onBlockLines={(lines) => {
                  blockLines.current = lines
                }}
              />
            </div>
          )
        )}
      </div>
    </div>
  )
}
