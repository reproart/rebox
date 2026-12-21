import { IconHighlight, IconMessageCirclePlus, IconNotes } from '@tabler/icons-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { readMessageSelection } from '@/components/chat/SelectionReply'

const PILL_HEIGHT = 36

/**
 * What can be done with words selected in a book: ask the model about them (a new chat about the book, the passage
 * quoted in the input, with where it is from), or keep them as a note (with the same source line). The text of a book
 * has the class of a message body, so the selection is read as in a chat (see SelectionReply).
 */
export function BookSelectionPill(props: {
  /** marks the selected words as a highlight of the book */
  onHighlight?: () => void
  onAsk?: (selection: { text: string }) => void
  onNote?: (selection: { text: string; markdown: string }) => void
}) {
  const { t } = useTranslation()
  const [pill, setPill] = useState<{ text: string; markdown: string; top: number; left: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // after the mouse button or the key is released: not while the selection is still being dragged
    const check = () => {
      const read = readMessageSelection(window.getSelection())
      setPill(read ? { text: read.text, markdown: read.markdown, top: read.top, left: read.left } : null)
    }
    const onUp = () => window.setTimeout(check, 0)
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setPill(null)
    }
    const hide = () => setPill(null)
    const onSelectionChange = () => {
      if (window.getSelection()?.isCollapsed) setPill(null)
    }
    document.addEventListener('mouseup', onUp)
    document.addEventListener('keyup', onUp)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('selectionchange', onSelectionChange)
    // the button belongs to the place on the screen where the text was: it goes when the page moves
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      document.removeEventListener('mouseup', onUp)
      document.removeEventListener('keyup', onUp)
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('selectionchange', onSelectionChange)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [])

  if (!pill) return null
  const done = () => {
    window.getSelection()?.removeAllRanges()
    setPill(null)
  }
  const divider = <span className="self-stretch w-px bg-chatbox-border-primary" />
  const buttonClass =
    'flex items-center gap-1.5 bg-transparent border-0 px-3 text-sm text-chatbox-secondary hover:bg-chatbox-background-secondary cursor-pointer h-full'
  return createPortal(
    <div
      ref={ref}
      // the click must not take the selection away before it is read
      onMouseDown={(e) => e.preventDefault()}
      className="flex items-center rounded-xl border border-solid border-chatbox-border-primary bg-chatbox-background-primary shadow-md overflow-hidden"
      style={{ position: 'fixed', top: pill.top, left: pill.left, height: PILL_HEIGHT, zIndex: 1100 }}
      data-testid="book-selection-pill"
    >
      {props.onHighlight && (
        <button
          type="button"
          className={buttonClass}
          data-testid="book-selection-highlight"
          onClick={() => {
            props.onHighlight?.()
            done()
          }}
        >
          {t('Highlight')}
          <IconHighlight size={16} />
        </button>
      )}
      {props.onAsk && (
        <>
          {props.onHighlight && divider}
          <button
            type="button"
            className={buttonClass}
            data-testid="book-selection-ask"
            onClick={() => {
              props.onAsk?.({ text: pill.text })
              done()
            }}
          >
            {t('Ask')}
            <IconMessageCirclePlus size={16} />
          </button>
        </>
      )}
      {props.onNote && (
        <>
          {(props.onHighlight || props.onAsk) && divider}
          <button
            type="button"
            className={buttonClass}
            data-testid="book-selection-note"
            onClick={() => {
              props.onNote?.({ text: pill.text, markdown: pill.markdown })
              done()
            }}
          >
            {t('Note')}
            <IconNotes size={16} />
          </button>
        </>
      )}
    </div>,
    document.body
  )
}
