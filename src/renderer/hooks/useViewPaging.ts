/**
 * Turning the pages of a chat or of the notes, as in the readers: the up and down arrows move by a page, and a click on
 * the empty field beside the column of text turns forward (right field) or back (left field).
 */
import type React from 'react'
import { useCallback, useEffect, useRef } from 'react'
import { turnPage } from '@/components/books/useReaderPaging'
import { useSettingsStore } from '@/stores/settingsStore'

/** What moves by the arrows itself: a field, and the controls that are steered by them */
const OWN_ARROWS =
  'input, textarea, select, [contenteditable="true"], video, audio, [role="slider"], [role="listbox"], [role="option"], [role="menu"], [role="menuitem"], [role="radiogroup"], [role="tablist"], [role="combobox"], [role="grid"], [role="spinbutton"]'
/** What lies over the page and takes the keys and the clicks: a window, a menu, the picture viewer, a reader */
const OVER_THE_PAGE =
  '[aria-modal="true"], [role="dialog"], [role="menu"], .pswp--open, [data-testid="document-reader"], [data-testid="book-reader"]'
/** What does something when clicked, or is content of its own: never the empty field */
const NOT_FIELD =
  'a, button, input, textarea, select, label, img, svg, video, audio, pre, table, [role="button"], [role="link"]'

/** Whether something is over the page now (a closed window may stay in the page, hidden: that one does not count) */
const covered = () =>
  Array.from(document.querySelectorAll(OVER_THE_PAGE)).some(
    (el) => el.checkVisibility?.({ visibilityProperty: true }) ?? true
  )

/** The page turn an arrow asks for, or null when the key is not one or something else is using it */
export function pageKey(e: KeyboardEvent): 1 | -1 | null {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return null
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return null
  if (e.target instanceof Element && e.target.closest(OWN_ARROWS)) return null
  if (covered()) return null
  return e.key === 'ArrowDown' ? 1 : -1
}

export function useViewPaging(options: {
  /** the area that scrolls */
  scroller: () => HTMLElement | null
  /** the column of text in it: the empty field is what is left and right of it */
  column: () => HTMLElement | null
  /** false: the caller takes the arrows itself (it has a list beside the text) */
  keys?: boolean
}) {
  const clicks = useSettingsStore((s) => s.readerClickPaging !== false)
  const latest = useRef(options)
  latest.current = options

  const keys = options.keys !== false
  useEffect(() => {
    if (!keys) return
    const onKey = (e: KeyboardEvent) => {
      const direction = pageKey(e)
      const el = direction && latest.current.scroller()
      if (!direction || !el) return
      e.preventDefault()
      turnPage(el, direction)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [keys])

  // a click that only closes a menu, or drops a selection, must not turn the page as well
  const spent = useRef(false)
  const onPointerDown = useCallback(() => {
    spent.current = covered() || window.getSelection()?.isCollapsed === false
  }, [])
  const onClick = useCallback(
    (e: React.MouseEvent) => {
      if (!clicks || spent.current || e.detail > 1 || e.button !== 0 || e.defaultPrevented) return
      const target = e.target as Element
      // (a click in a window opened from here reaches this handler too, but is not a click on the page)
      if (!e.currentTarget.contains(target) || target.closest(NOT_FIELD)) return
      if (window.getSelection()?.isCollapsed === false) return
      const el = latest.current.scroller()
      const column = latest.current.column()?.getBoundingClientRect()
      if (!el || !column) return
      // the scrollbar is not the field
      if (e.clientX >= el.getBoundingClientRect().left + el.clientWidth) return
      if (e.clientX < column.left) turnPage(el, -1)
      else if (e.clientX > column.right) turnPage(el, 1)
    },
    [clicks]
  )

  return { onPointerDown, onClick }
}
