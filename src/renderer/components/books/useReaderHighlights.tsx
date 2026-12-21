import { Button, Textarea } from '@mantine/core'
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BookHighlight } from '@/stores/uiStore'
import { anchorOf, isInside, rangeFor, type TextAnchor } from './anchors'

/**
 * The highlights of a text that a reader draws (a book chapter, a document): found again in the drawn text, painted by
 * the browser, taken off or given a note by a click on them, and made from the selection. One thing for every reader, so
 * that a book and a document behave alike (see BookReader.tsx and DocumentReader.tsx).
 */

type HighlightApi = { set: (name: string, h: unknown) => void; delete: (name: string) => void }
const highlightApi = (): HighlightApi | undefined =>
  typeof CSS !== 'undefined' ? (CSS as unknown as { highlights?: HighlightApi }).highlights : undefined

/** The browser paints the ranges (the CSS highlights "book-highlight", and "book-highlight-note" for those with a note) */
function paint(plain: Range[], withNote: Range[]) {
  const api = highlightApi()
  const Highlight = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
  if (!api || !Highlight) return
  if (plain.length + withNote.length === 0) api.delete('book-highlight')
  else api.set('book-highlight', new Highlight(...plain, ...withNote))
  if (withNote.length === 0) api.delete('book-highlight-note')
  else api.set('book-highlight-note', new Highlight(...withNote))
}

export function useReaderHighlights(options: {
  /** the element that holds the drawn text */
  root: RefObject<HTMLElement | null>
  scroller: RefObject<HTMLElement | null>
  /** the highlights of the text that is open now */
  highlights: BookHighlight[]
  /** the text drawn (a change of it paints again), the type and the width */
  redrawKey: unknown
  onAdd: (anchor: TextAnchor) => void
  onRemove: (id: string) => void
  onNote: (id: string, note: string) => void
}) {
  const { root, scroller, highlights } = options
  const ranges = useRef<{ id: string; range: Range }[]>([])
  const want = useRef<string | null>(null)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)

  const scrollToRange = useCallback(
    (id: string): boolean => {
      const target = ranges.current.find((f) => f.id === id)
      const box = scroller.current
      if (!target || !box) return false
      const rect = target.range.getBoundingClientRect()
      box.scrollTop += rect.top - box.getBoundingClientRect().top - box.clientHeight / 3
      return true
    },
    [scroller]
  )

  // painted again when the text, the type or the highlights change
  // biome-ignore lint/correctness/useExhaustiveDependencies: `redrawKey` stands for what changes the drawn text
  useEffect(() => {
    const el = root.current
    const found: { id: string; range: Range; note: boolean }[] = []
    if (el) {
      for (const h of highlights) {
        const range = rangeFor(el, h)
        if (range) found.push({ id: h.id, range, note: !!h.note?.trim() })
      }
    }
    ranges.current = found
    paint(
      found.filter((f) => !f.note).map((f) => f.range),
      found.filter((f) => f.note).map((f) => f.range)
    )
    // a highlight that was chosen in a list: the text goes to it once it is drawn
    if (want.current && scrollToRange(want.current)) want.current = null
  }, [highlights, options.redrawKey, root, scrollToRange])
  useEffect(() => () => paint([], []), [])

  /** goes to a highlight of the open text now, or when the text it is in has been drawn */
  const focus = useCallback(
    (id: string) => {
      want.current = id
      if (scrollToRange(id)) want.current = null
    },
    [scrollToRange]
  )

  /** marks the words that are selected */
  const highlightSelection = useCallback(() => {
    const el = root.current
    const selection = window.getSelection()
    if (!el || !selection || selection.rangeCount === 0) return
    const anchor = anchorOf(el, selection.getRangeAt(0))
    if (anchor) options.onAdd(anchor)
  }, [root, options.onAdd])

  /** A click on a highlight (not the end of a selection) opens its menu; true when it did */
  const onClick = useCallback((e: React.MouseEvent): boolean => {
    if (window.getSelection()?.isCollapsed !== false && ranges.current.length > 0) {
      const caret = document.caretRangeFromPoint?.(e.clientX, e.clientY)
      const hit = caret && ranges.current.find((h) => isInside(h.range, caret.startContainer, caret.startOffset))
      if (hit && !(e.target as HTMLElement).closest('a')) {
        setMenu({ id: hit.id, x: e.clientX, y: e.clientY })
        return true
      }
    }
    setMenu(null)
    return false
  }, [])

  const menuEl = menu ? (
    <HighlightMenu
      key={menu.id}
      x={menu.x}
      y={menu.y}
      highlight={highlights.find((h) => h.id === menu.id)}
      onNote={(note) => {
        options.onNote(menu.id, note)
        setMenu(null)
      }}
      onRemove={() => {
        options.onRemove(menu.id)
        setMenu(null)
      }}
    />
  ) : null

  return { highlightSelection, onClick, focus, menu: menuEl, menuOpen: menu !== null, closeMenu: () => setMenu(null) }
}

/** What a click on a highlight offers: a note of the reader's own on it, and taking it off */
function HighlightMenu(props: {
  x: number
  y: number
  highlight: BookHighlight | undefined
  onNote: (note: string) => void
  onRemove: () => void
}) {
  const { t } = useTranslation()
  const [note, setNote] = useState(props.highlight?.note ?? '')
  return (
    <div
      className="fixed z-[1100] w-64 rounded-md border border-solid border-chatbox-border-primary bg-chatbox-background-primary p-2 shadow-md"
      style={{ left: Math.max(8, Math.min(props.x, window.innerWidth - 280)), top: props.y + 12 }}
      data-testid="book-highlight-menu"
    >
      <Textarea
        size="xs"
        autosize
        minRows={2}
        maxRows={6}
        value={note}
        placeholder={t('A note on this highlight (the model sees it)') ?? ''}
        aria-label={t('A note on this highlight') ?? 'Note'}
        data-testid="book-highlight-note"
        onChange={(e) => setNote(e.currentTarget.value)}
      />
      <div className="mt-1 flex items-center justify-between gap-1">
        <Button size="compact-xs" variant="subtle" color="red" onClick={props.onRemove}>
          {t('Remove highlight')}
        </Button>
        <Button
          size="compact-xs"
          variant="light"
          data-testid="book-highlight-note-save"
          onClick={() => props.onNote(note.trim())}
        >
          {t('Save')}
        </Button>
      </div>
    </div>
  )
}
