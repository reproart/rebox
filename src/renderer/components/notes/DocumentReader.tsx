import { ActionIcon, Text, Tooltip } from '@mantine/core'
import { withoutTrailingTagLine } from '@shared/tags'
import { IconArrowLeft, IconArrowRight, IconMinimize } from '@tabler/icons-react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import WindowControls from '@/components/layout/WindowControls'
import useNeedRoomForWinControls from '@/hooks/useNeedRoomForWinControls'
import { getOS } from '@/packages/navigator'
import { NoteText } from './NoteText'

/** "Ctrl+Shift+R", or "⌘⇧R" on a Mac: the keys that start and end the reading mode */
export function readerShortcutLabel(): string {
  return getOS() === 'Mac' ? '⌘⇧R' : 'Ctrl+Shift+R'
}

/**
 * The reading mode of a document: the window holds nothing but its text, in a column of a comfortable width and a
 * larger type, like a book reader. A slim bar stays on top for the window's own buttons (on Windows and Linux they are
 * drawn by the page) and the way out. Esc and the shortcut end it; ← and → turn to the document before and after.
 * Drawn above the page (the page under it is not changed), so the place in the text is not lost.
 */
export function DocumentReader(props: {
  /** the file's name and its text (null while it is read) */
  id: string
  name: string
  text: string | null
  /** where to start, from 0 to 1 of the way down the text; a new document starts at the top */
  startAt: number
  hasPrev: boolean
  hasNext: boolean
  onPrev: () => void
  onNext: () => void
  /** `at` is how far down the text the reader was (0–1), so the page under it can be put in the same place */
  onClose: (at: number) => void
}) {
  const { t } = useTranslation()
  const { needRoomForMacWindowControls } = useNeedRoomForWinControls()
  const scroller = useRef<HTMLDivElement>(null)
  const at = () => {
    const el = scroller.current
    if (!el || el.scrollHeight <= el.clientHeight) return 0
    return el.scrollTop / (el.scrollHeight - el.clientHeight)
  }

  // the first document starts where the page was; the next ones at the top. The text is read after the first frame, so
  // the place is set again when it arrives (once)
  const placed = useRef<string | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: placed once per document and text
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || props.text === null) return
    const key = `${props.id}`
    if (placed.current === key) return
    placed.current = key
    el.scrollTop = props.startAt * Math.max(0, el.scrollHeight - el.clientHeight)
  }, [props.id, props.text === null])

  // biome-ignore lint/correctness/useExhaustiveDependencies: the handlers are the latest ones each time
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = getOS() === 'Mac' ? e.metaKey : e.ctrlKey
      if (e.key === 'Escape' || (mod && e.shiftKey && e.code === 'KeyR')) {
        e.preventDefault()
        e.stopPropagation()
        props.onClose(at())
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      if (e.key === 'ArrowLeft' && props.hasPrev) {
        e.preventDefault()
        props.onPrev()
      } else if (e.key === 'ArrowRight' && props.hasNext) {
        e.preventDefault()
        props.onNext()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  const step = (label: string, icon: typeof IconArrowLeft, enabled: boolean, onClick: () => void) => (
    <Tooltip label={label} withArrow openDelay={400}>
      <ActionIcon
        variant="subtle"
        color="chatbox-tertiary"
        size="md"
        aria-label={label}
        disabled={!enabled}
        onClick={onClick}
      >
        <ScalableIcon icon={icon} size={16} />
      </ActionIcon>
    </Tooltip>
  )

  return createPortal(
    <div
      className="fixed inset-0 z-[1000] flex flex-col bg-chatbox-background-primary"
      data-testid="document-reader"
      role="document"
    >
      <div className="title-bar app-titlebar flex flex-none items-center gap-1 px-4">
        <div className={needRoomForMacWindowControls ? 'w-16 flex-none' : 'hidden'} />
        <div className="controls flex flex-none items-center">
          {step(t('Previous document'), IconArrowLeft, props.hasPrev, props.onPrev)}
          {step(t('Next document'), IconArrowRight, props.hasNext, props.onNext)}
        </div>
        <Text size="sm" c="chatbox-tertiary" truncate flex={1} ta="center" px="md">
          {props.name}
        </Text>
        <Tooltip label={`${t('Leave the reading mode')} · Esc`} withArrow openDelay={400}>
          <ActionIcon
            className="controls"
            variant="subtle"
            color="chatbox-tertiary"
            size="md"
            aria-label={t('Leave the reading mode')}
            data-testid="document-reader-exit"
            onClick={() => props.onClose(at())}
          >
            <ScalableIcon icon={IconMinimize} size={16} />
          </ActionIcon>
        </Tooltip>
        <WindowControls className="-mr-4 ml-2" />
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto" data-testid="document-reader-scroll">
        <div
          className="mx-auto px-6 pb-24 pt-6"
          style={{ maxWidth: '46rem', fontSize: '17px', lineHeight: 1.75 }}
          data-testid="document-reader-text"
        >
          {props.text === null ? (
            <Text size="sm" c="chatbox-tertiary">
              {t('Reading the note…')}
            </Text>
          ) : (
            <NoteText id={`reader-${props.id}`} text={withoutTrailingTagLine(props.text)} />
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
