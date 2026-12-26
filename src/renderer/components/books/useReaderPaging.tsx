import { ActionIcon } from '@mantine/core'
import { IconChevronDown, IconChevronUp } from '@tabler/icons-react'
import { type RefObject, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { useSettingsStore } from '@/stores/settingsStore'

/**
 * Turning the pages of a reader (a book, a document) with a click on the empty field around the text, as on an e-reader:
 * the right field turns forward, the left one back, by most of the window's height, as Page Down and Page Up do. Off in
 * the settings for those who want nothing but the text to react (Settings → Chat). Clicks on the text, a link, a
 * highlight, the end of a selection, a double click, or any click while a list or a menu is open, do not turn the page.
 */

/** A page is this share of the window's height: a few lines of the page before stay in sight */
const PAGE_SHARE = 0.9
/** The marks on the elements a click may start from: the scrolling area and the box that holds the text */
export const PAGE_FIELD = 'data-reader-field'

export type PageMove = { to: number } | 'start' | 'end'

/** Where a page turn goes from the place the text is at; 'end' and 'start' when it is already there */
export function pageMove(
  metrics: { scrollTop: number; clientHeight: number; scrollHeight: number },
  direction: 1 | -1
): PageMove {
  const max = Math.max(0, metrics.scrollHeight - metrics.clientHeight)
  if (direction === 1) {
    if (metrics.scrollTop >= max - 2) return 'end'
    return { to: Math.min(max, metrics.scrollTop + metrics.clientHeight * PAGE_SHARE) }
  }
  if (metrics.scrollTop <= 2) return 'start'
  return { to: Math.max(0, metrics.scrollTop - metrics.clientHeight * PAGE_SHARE) }
}

/** Where a page turn is taking an area, while it glides there */
const heading = new WeakMap<HTMLElement, { start: number; to: number; until: number }>()

/** Turns a page of a scrolling area; says so when the text has nothing further that way */
export function turnPage(el: HTMLElement, direction: 1 | -1): 'end' | 'start' | null {
  const going = heading.get(el)
  // a second press while the first is still gliding counts from where that one is going; once the text has been moved
  // some other way (the wheel, a jump) the place it is at counts
  const gliding =
    going &&
    going.until > Date.now() &&
    el.scrollTop >= Math.min(going.start, going.to) - 1 &&
    el.scrollTop <= Math.max(going.start, going.to) + 1
  const from = gliding ? going.to : el.scrollTop
  const move = pageMove({ scrollTop: from, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight }, direction)
  if (typeof move !== 'string') {
    heading.set(el, { start: el.scrollTop, to: move.to, until: Date.now() + 500 })
    el.scrollTo({ top: move.to, behavior: 'smooth' })
    return null
  }
  // past the end only once the text has got there
  return typeof pageMove(el, direction) === 'string' ? move : null
}

export function useReaderPaging(options: {
  scroller: RefObject<HTMLElement | null>
  /** the box with the text: the click is on its left or its right half */
  text: RefObject<HTMLElement | null>
  /** a list or a menu is open: a click then only closes it, it does not turn the page */
  blocked: boolean
  /** the page is turned past the end of the text, or back past its start (a book goes on to the next chapter) */
  onEnd?: () => void
  onStart?: () => void
}) {
  const { scroller, text, blocked } = options
  const enabled = useSettingsStore((s) => s.readerClickPaging !== false)

  const turn = useCallback(
    /** `held`: the key is being held down, which stops at the end of a chapter instead of running through the book */
    (direction: 1 | -1, held = false) => {
      const el = scroller.current
      if (!el) return
      const past = turnPage(el, direction)
      if (past === 'end' && !held) options.onEnd?.()
      else if (past === 'start' && !held) options.onStart?.()
    },
    [scroller, options.onEnd, options.onStart]
  )

  const onClick = useCallback(
    (e: React.MouseEvent) => {
      if (!enabled || blocked || e.detail > 1 || e.button !== 0) return
      // only a click that starts on the field, not on the text or a control
      if (!(e.target as HTMLElement).hasAttribute?.(PAGE_FIELD)) return
      // the end of a selection dragged over the field is not a click
      if (window.getSelection()?.isCollapsed === false) return
      const box = text.current?.getBoundingClientRect()
      const middle = box ? box.left + box.width / 2 : window.innerWidth / 2
      turn(e.clientX < middle ? -1 : 1)
    },
    [enabled, blocked, text, turn]
  )

  return { enabled, turn, onClick }
}

/** Two quiet buttons in the lower right corner of the reader, clear only when the pointer is near them */
export function PageButtons(props: { onTurn: (direction: 1 | -1) => void }) {
  const { t } = useTranslation()
  return (
    <div className="group absolute bottom-3 right-5 z-10 flex flex-col gap-1 p-3" data-testid="reader-page-buttons">
      {([-1, 1] as const).map((direction) => (
        <ActionIcon
          key={direction}
          variant="light"
          color="gray"
          size="md"
          radius="xl"
          className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          aria-label={direction === 1 ? (t('Page down') ?? '') : (t('Page up') ?? '')}
          data-testid={direction === 1 ? 'reader-page-down' : 'reader-page-up'}
          onClick={() => props.onTurn(direction)}
        >
          <ScalableIcon icon={direction === 1 ? IconChevronDown : IconChevronUp} size={16} />
        </ActionIcon>
      ))}
    </div>
  )
}
