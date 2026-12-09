import { IconArrowBackUp } from '@tabler/icons-react'
import { type FC, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useUIStore } from '@/stores/uiStore'

/**
 * The text of a selection as a quote for the input box: every line behind "> ", and an empty line
 * after it where the reply is typed. Runs of empty lines are squeezed to one.
 */
export function formatSelectionQuote(selected: string): string {
  const lines = selected
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .split('\n')
  return `${lines.map((line) => (line ? `> ${line}` : '>')).join('\n')}\n\n`
}

const MESSAGE_BODY = '.msg-content'
const PILL_HEIGHT = 36
const PILL_WIDTH = 92
const GAP = 6

/** The element of a message body a selection node is in */
function bodyOf(node: Node | null): Element | null {
  const element = node instanceof Element ? node : (node?.parentElement ?? null)
  return element?.closest(MESSAGE_BODY) ?? null
}

/** The selection when it is real text inside one message body, with where to put the button */
export function readMessageSelection(selection: Selection | null) {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const body = bodyOf(selection.anchorNode)
  if (!body || body !== bodyOf(selection.focusNode)) return null
  const text = selection.toString()
  if (!text.trim()) return null
  const range = selection.getRangeAt(0)
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0)
  const first = rects[0] ?? range.getBoundingClientRect()
  const last = rects[rects.length - 1] ?? first
  // above the first line; below the last one when the first is at the top edge
  const above = first.top - PILL_HEIGHT - GAP
  const top = above >= 8 ? above : last.bottom + GAP
  const left = Math.min(Math.max(8, first.left), window.innerWidth - PILL_WIDTH - 8)
  return { text, top, left }
}

/**
 * "Reply" next to a selection inside a message: puts the selected text into the input box as a quote,
 * so the answer can be typed under it.
 */
export const SelectionReply: FC = () => {
  const { t } = useTranslation()
  const setQuote = useUIStore((state) => state.setQuote)
  const [pill, setPill] = useState<{ text: string; top: number; left: number } | null>(null)
  const pillRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    // after the mouse button or the key is released: not while the selection is still being dragged
    const check = () => setPill(readMessageSelection(window.getSelection()))
    const onUp = () => window.setTimeout(check, 0)
    const onDown = (e: MouseEvent) => {
      if (!pillRef.current?.contains(e.target as Node)) setPill(null)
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

  const reply = useCallback(() => {
    if (!pill) return
    setQuote(formatSelectionQuote(pill.text))
    window.getSelection()?.removeAllRanges()
    setPill(null)
  }, [pill, setQuote])

  if (!pill) return null
  return createPortal(
    <button
      ref={pillRef}
      type="button"
      // the click must not take the selection away before it is read
      onMouseDown={(e) => e.preventDefault()}
      onClick={reply}
      className="flex items-center gap-1.5 rounded-xl border border-solid border-chatbox-border-primary bg-chatbox-background-primary px-3 text-sm text-chatbox-secondary shadow-md hover:bg-chatbox-background-secondary cursor-pointer"
      style={{
        position: 'fixed',
        top: pill.top,
        left: pill.left,
        height: PILL_HEIGHT,
        width: PILL_WIDTH,
        zIndex: 1000,
      }}
    >
      {t('Reply')}
      <IconArrowBackUp size={16} />
    </button>,
    document.body
  )
}

export default SelectionReply
