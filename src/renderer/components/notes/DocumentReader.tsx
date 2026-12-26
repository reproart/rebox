import { ActionIcon, Button, Text, TextInput, Tooltip } from '@mantine/core'
import { withoutTrailingTagLine } from '@shared/tags'
import {
  IconArrowLeft,
  IconArrowRight,
  IconChevronDown,
  IconChevronUp,
  IconHighlight,
  IconList,
  IconMinimize,
  IconSearch,
  IconTextDecrease,
  IconTextIncrease,
  IconViewportNarrow,
  IconViewportWide,
  IconX,
} from '@tabler/icons-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import WindowControls from '@/components/layout/WindowControls'
import useNeedRoomForWinControls from '@/hooks/useNeedRoomForWinControls'
import { getOS } from '@/packages/navigator'
import { useUIStore } from '@/stores/uiStore'
import { BookSelectionPill } from '@/components/books/BookSelectionPill'
import { useReaderHighlights } from '@/components/books/useReaderHighlights'
import { PAGE_FIELD, PageButtons, useReaderPaging } from '@/components/books/useReaderPaging'
import { NoteText } from './NoteText'
import {
  collectMatches,
  documentHeadings,
  READER_FONT_AUTO_CSS,
  READER_FONT_DEFAULT,
  stepFontSize,
} from './reader-tools'

/** "Ctrl+Shift+R", or "⌘⇧R" on a Mac: the keys that start and end the reading mode */
export function readerShortcutLabel(): string {
  return getOS() === 'Mac' ? '⌘⇧R' : 'Ctrl+Shift+R'
}

type HighlightApi = { set: (name: string, h: unknown) => void; delete: (name: string) => void }
const highlights = (): HighlightApi | undefined =>
  typeof CSS !== 'undefined' ? (CSS as unknown as { highlights?: HighlightApi }).highlights : undefined

export function paint(all: Range[], current: Range | undefined) {
  const api = highlights()
  const Highlight = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
  if (!api || !Highlight) return
  if (all.length === 0) {
    api.delete('reader-search')
    api.delete('reader-search-current')
    return
  }
  api.set('reader-search', new Highlight(...all))
  if (current) api.set('reader-search-current', new Highlight(current))
}

/**
 * The reading mode of a document: the window holds nothing but its text, in a column of a comfortable width and a
 * larger type, like a book reader. A slim bar stays on top for the window's own buttons (on Windows and Linux they are
 * drawn by the page), the way out, the contents, the size of type and the search. Esc and the shortcut end it; ← and →
 * turn to the document before and after. Drawn above the page (the page under it is not changed), so the place in the
 * text is not lost.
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
  /** where the highlights of this document are kept (see shared/highlight-context.ts); without it there are none */
  marksKey?: string
}) {
  const { t } = useTranslation()
  const { needRoomForMacWindowControls } = useNeedRoomForWinControls()
  // null: the automatic size, which follows the window, until a size button is used
  const fontSize = useUIStore((s) => s.readerFontSize)
  const setFontSize = useUIStore((s) => s.setReaderFontSize)
  const widthFull = useUIStore((s) => s.readerWidthFull)
  const setWidthFull = useUIStore((s) => s.setReaderWidthFull)
  const scroller = useRef<HTMLDivElement>(null)
  const textBox = useRef<HTMLDivElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const [tocOpen, setTocOpen] = useState(false)
  const [tocTab, setTocTab] = useState<'contents' | 'highlights'>('contents')
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<Range[]>([])
  const [current, setCurrent] = useState(0)
  const [activeHeading, setActiveHeading] = useState(0)

  const body = props.text === null ? null : withoutTrailingTagLine(props.text)
  const headings = useMemo(() => (body === null ? [] : documentHeadings(body)), [body])

  // ---- the highlights of this document: the same as in a book (see BookReader.tsx)
  const marksKey = props.marksKey
  const marks = useUIStore((s) => (marksKey ? s.bookMarks[marksKey] : undefined))
  const addHighlight = useUIStore((s) => s.addBookHighlight)
  const removeHighlight = useUIStore((s) => s.removeBookHighlight)
  const setHighlightNote = useUIStore((s) => s.setBookHighlightNote)
  const highlights = useMemo(() => marks?.highlights ?? [], [marks?.highlights])
  const hl = useReaderHighlights({
    root: textBox,
    scroller,
    highlights,
    redrawKey: `${body}|${fontSize}|${widthFull}`,
    onAdd: (anchor) => {
      if (marksKey) addHighlight(marksKey, { id: crypto.randomUUID(), chapter: 0, createdAt: Date.now(), ...anchor })
    },
    onRemove: (id) => marksKey && removeHighlight(marksKey, id),
    onNote: (id, note) => marksKey && setHighlightNote(marksKey, id, note),
  })

  // ---- pages: a click on the empty field, Page Down and Page Up (a document has no chapters: nothing past its ends)
  const paging = useReaderPaging({
    scroller,
    text: textBox,
    blocked: tocOpen || searchOpen || hl.menuOpen,
  })
  // the keys of the page work from the start: the text area has the focus
  useEffect(() => {
    scroller.current?.focus({ preventScroll: true })
  }, [])

  const at = () => {
    const el = scroller.current
    if (!el || el.scrollHeight <= el.clientHeight) return 0
    return el.scrollTop / (el.scrollHeight - el.clientHeight)
  }
  const goTo = (fraction: number) => {
    const el = scroller.current
    if (el) el.scrollTop = fraction * Math.max(0, el.scrollHeight - el.clientHeight)
  }

  // the first document starts where the page was; the next ones at the top. The text is read after the first frame, so
  // the place is set when it arrives (once)
  const placed = useRef<string | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: placed once per document and text
  useLayoutEffect(() => {
    if (props.text === null || placed.current === props.id) return
    placed.current = props.id
    goTo(props.startAt)
  }, [props.id, props.text === null])

  // a change of the type or of the width keeps the place in the text (the text grows or shrinks around it)
  const keepAt = useRef<number | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs after the size or the width changed
  useLayoutEffect(() => {
    if (keepAt.current === null) return
    goTo(keepAt.current)
    keepAt.current = null
  }, [fontSize, widthFull])
  const changeFont = (size: number | null) => {
    if (size === fontSize) return
    keepAt.current = at()
    setFontSize(size)
  }
  // a step from the automatic size starts at the size that is on the screen now
  const stepFont = (dir: -1 | 1) => {
    const drawn = textBox.current ? Number.parseFloat(getComputedStyle(textBox.current).fontSize) : Number.NaN
    changeFont(stepFontSize(fontSize ?? (Number.isFinite(drawn) ? drawn : READER_FONT_DEFAULT), dir))
  }
  const toggleWidth = () => {
    keepAt.current = at()
    setWidthFull(!widthFull)
  }

  // the headings as they are drawn, in order: the contents lead to them
  const drawnHeadings = () =>
    Array.from(textBox.current?.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6') ?? []) as HTMLElement[]
  const drawnFor = (i: number): HTMLElement | undefined => {
    const drawn = drawnHeadings()
    if (drawn.length === headings.length) return drawn[i]
    const want = headings[i]?.text.toLocaleLowerCase()
    return drawn.find((el) => (el.textContent ?? '').trim().toLocaleLowerCase() === want) ?? drawn[i]
  }
  const scrollToElement = (el: HTMLElement, offset: number) => {
    const box = scroller.current
    if (!box) return
    box.scrollTo({
      top: box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top - offset,
      behavior: 'smooth',
    })
  }

  // which part of the contents the reader is in
  // biome-ignore lint/correctness/useExhaustiveDependencies: follows the scroll while the contents are open
  useEffect(() => {
    const box = scroller.current
    if (!tocOpen || !box) return
    let frame = 0
    const update = () => {
      frame = 0
      const top = box.getBoundingClientRect().top + 60
      const drawn = drawnHeadings()
      let found = 0
      for (let i = 0; i < drawn.length; i++) {
        if (drawn[i].getBoundingClientRect().top <= top) found = i
        else break
      }
      // at the very end the last heading is the one, though it may never come up to the top
      const scrollable = box.scrollHeight > box.clientHeight + 4
      if (scrollable && box.scrollTop + box.clientHeight >= box.scrollHeight - 2) found = drawn.length - 1
      setActiveHeading(Math.max(0, found))
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    box.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      box.removeEventListener('scroll', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [tocOpen, body, fontSize])

  // the search: the places of the words are found in the drawn text again when the word, the text or the type changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    const found = searchOpen && textBox.current ? collectMatches(textBox.current, query) : []
    setMatches(found)
    setCurrent(0)
  }, [searchOpen, query, body, fontSize])
  // biome-ignore lint/correctness/useExhaustiveDependencies: `current` moves the mark
  useEffect(() => {
    paint(matches, matches[current])
    const range = matches[current]
    const box = scroller.current
    if (range && box) {
      const rect = range.getBoundingClientRect()
      const view = box.getBoundingClientRect()
      if (rect.top < view.top + 40 || rect.bottom > view.bottom - 40) {
        box.scrollTop += rect.top - view.top - view.height / 3
      }
    }
  }, [matches, current])
  useEffect(() => () => paint([], undefined), [])

  const stepMatch = (d: 1 | -1) => {
    if (matches.length === 0) return
    setCurrent((c) => (c + d + matches.length) % matches.length)
  }
  const closeSearch = () => {
    setSearchOpen(false)
    setQuery('')
  }
  const openSearch = () => {
    setSearchOpen(true)
    setTimeout(() => {
      searchInput.current?.focus()
      searchInput.current?.select()
    }, 0)
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: the handlers are the latest ones each time
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = getOS() === 'Mac' ? e.metaKey : e.ctrlKey
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
      if (mod && e.shiftKey && e.code === 'KeyR') {
        e.preventDefault()
        e.stopPropagation()
        props.onClose(at())
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        // the search first, then the contents, then the reader itself
        if (hl.menuOpen) hl.closeMenu()
        else if (searchOpen) closeSearch()
        else if (tocOpen) setTocOpen(false)
        else props.onClose(at())
        return
      }
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        e.stopPropagation()
        openSearch()
        return
      }
      if (mod && !e.altKey && (e.key === '+' || e.key === '=')) {
        e.preventDefault()
        stepFont(1)
        return
      }
      if (mod && !e.altKey && e.key === '-') {
        e.preventDefault()
        stepFont(-1)
        return
      }
      if (mod && !e.altKey && e.key === '0') {
        e.preventDefault()
        changeFont(null)
        return
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      // up and down turn pages (in the contents, and in a highlight's menu, they stay the list's own)
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !tocOpen && !hl.menuOpen) {
        e.preventDefault()
        paging.turn(e.key === 'ArrowDown' ? 1 : -1)
        return
      }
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

  const tool = (
    label: string,
    icon: typeof IconArrowLeft,
    onClick: () => void,
    opts?: { enabled?: boolean; on?: boolean }
  ) => (
    <Tooltip label={label} withArrow openDelay={400}>
      <ActionIcon
        className="controls"
        variant={opts?.on ? 'light' : 'subtle'}
        color={opts?.on ? undefined : 'chatbox-tertiary'}
        size="md"
        aria-label={label}
        aria-pressed={opts?.on}
        disabled={opts?.enabled === false}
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
        <div className="flex flex-none items-center">
          {tool(
            t('Contents'),
            IconList,
            () => {
              setTocTab('contents')
              setTocOpen(!tocOpen || tocTab !== 'contents')
            },
            { enabled: headings.length > 0, on: tocOpen && tocTab === 'contents' }
          )}
          {marksKey &&
            tool(
              t('Highlights'),
              IconHighlight,
              () => {
                setTocTab('highlights')
                setTocOpen(!tocOpen || tocTab !== 'highlights')
              },
              { on: tocOpen && tocTab === 'highlights' }
            )}
          {tool(t('Previous document'), IconArrowLeft, props.onPrev, { enabled: props.hasPrev })}
          {tool(t('Next document'), IconArrowRight, props.onNext, { enabled: props.hasNext })}
        </div>
        <Text size="sm" c="chatbox-tertiary" truncate flex={1} ta="center" px="md">
          {props.name}
        </Text>
        <div className="flex flex-none items-center">
          {tool(`${t('Smaller text')} · ${fontSize ?? t('Auto')}`, IconTextDecrease, () => stepFont(-1))}
          {tool(`${t('Larger text')} · ${fontSize ?? t('Auto')}`, IconTextIncrease, () => stepFont(1))}
          {fontSize !== null && (
            <Tooltip
              label={`${t('Size of the text follows the window')} · ${getOS() === 'Mac' ? '⌘0' : 'Ctrl+0'}`}
              withArrow
            >
              <Button
                className="controls"
                size="compact-xs"
                variant="subtle"
                color="gray"
                data-testid="document-reader-auto"
                onClick={() => changeFont(null)}
              >
                {t('Auto')}
              </Button>
            </Tooltip>
          )}
          {tool(
            widthFull ? t('Column of a comfortable width') : t('Full width of the window'),
            widthFull ? IconViewportNarrow : IconViewportWide,
            toggleWidth
          )}
          {tool(t('Search in the document'), IconSearch, () => (searchOpen ? closeSearch() : openSearch()), {
            on: searchOpen,
          })}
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
        </div>
        <WindowControls className="-mr-4 ml-2" />
      </div>

      <div className="relative min-h-0 flex-1">
        {marksKey && <BookSelectionPill onHighlight={hl.highlightSelection} />}
        {marksKey && hl.menu}
        {tocOpen && (
          <nav
            className="absolute bottom-0 left-0 top-0 z-10 w-72 max-w-[80%] overflow-y-auto border-0 border-r border-solid border-chatbox-border-primary bg-chatbox-background-primary py-2"
            data-testid="document-reader-contents"
            aria-label={t('Contents') ?? 'Contents'}
          >
            {tocTab === 'contents' &&
              headings.map((h, i) => (
                <button
                  // biome-ignore lint/suspicious/noArrayIndexKey: the same heading can repeat
                  key={i}
                  type="button"
                  data-active={i === activeHeading ? 'true' : undefined}
                  title={h.text}
                  className={`block w-full cursor-pointer truncate border-0 bg-transparent py-1 pr-3 text-left text-[13px] hover:bg-chatbox-background-secondary ${i === activeHeading ? 'font-semibold text-[var(--chatbox-tint-brand)]' : 'text-chatbox-primary'}`}
                  style={{ paddingLeft: 16 + (h.level - 1) * 14 }}
                  onClick={() => {
                    const el = drawnFor(i)
                    if (el) scrollToElement(el, 16)
                    setActiveHeading(i)
                    // the list is shut once a place is chosen: the text is what the reader came for
                    setTocOpen(false)
                  }}
                >
                  {h.text}
                </button>
              ))}
            {tocTab === 'highlights' && (
              <div data-testid="document-reader-highlights">
                {highlights.length === 0 ? (
                  <Text size="xs" c="chatbox-tertiary" px="md" py="sm">
                    {t('No highlights yet. Select words to highlight them.')}
                  </Text>
                ) : (
                  highlights.map((h) => (
                    <div key={h.id} className="group flex items-start gap-1 pr-2" data-testid="document-highlight-item">
                      <button
                        type="button"
                        className="block min-w-0 flex-1 cursor-pointer border-0 bg-transparent px-4 py-1.5 text-left hover:bg-chatbox-background-secondary"
                        onClick={() => {
                          hl.focus(h.id)
                          setTocOpen(false)
                        }}
                      >
                        <Text size="xs" lineClamp={3}>
                          {h.text}
                        </Text>
                        {h.note && (
                          <Text size="xs" c="chatbox-tertiary" fs="italic" lineClamp={3}>
                            {h.note}
                          </Text>
                        )}
                      </button>
                      <ActionIcon
                        variant="subtle"
                        size="xs"
                        mt={6}
                        color="chatbox-tertiary"
                        aria-label={t('Remove') ?? ''}
                        onClick={() => marksKey && removeHighlight(marksKey, h.id)}
                      >
                        <ScalableIcon icon={IconX} size={12} />
                      </ActionIcon>
                    </div>
                  ))
                )}
              </div>
            )}
          </nav>
        )}

        {searchOpen && (
          <div
            className="absolute right-6 top-2 z-20 flex items-center gap-1 rounded-md border border-solid border-chatbox-border-primary bg-chatbox-background-primary p-1 shadow-md"
            data-testid="document-reader-search"
          >
            <TextInput
              ref={searchInput}
              size="xs"
              w={190}
              value={query}
              placeholder={t('Search in the document') ?? ''}
              aria-label={t('Search in the document') ?? 'Search'}
              onChange={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  stepMatch(e.shiftKey ? -1 : 1)
                }
              }}
            />
            <Text size="xs" c="chatbox-tertiary" miw={52} ta="center" data-testid="document-reader-count">
              {query.trim() === '' ? '' : matches.length === 0 ? t('No matches') : `${current + 1} / ${matches.length}`}
            </Text>
            <ActionIcon
              variant="subtle"
              size="sm"
              color="chatbox-tertiary"
              aria-label={t('Previous match') ?? ''}
              onClick={() => stepMatch(-1)}
            >
              <ScalableIcon icon={IconChevronUp} size={14} />
            </ActionIcon>
            <ActionIcon
              variant="subtle"
              size="sm"
              color="chatbox-tertiary"
              aria-label={t('Next match') ?? ''}
              onClick={() => stepMatch(1)}
            >
              <ScalableIcon icon={IconChevronDown} size={14} />
            </ActionIcon>
            <ActionIcon
              variant="subtle"
              size="sm"
              color="chatbox-tertiary"
              aria-label={t('Close') ?? ''}
              onClick={closeSearch}
            >
              <ScalableIcon icon={IconX} size={14} />
            </ActionIcon>
          </div>
        )}

        {paging.enabled && <PageButtons onTurn={paging.turn} />}
        <div
          ref={scroller}
          tabIndex={-1}
          className="h-full overflow-y-auto outline-none"
          data-testid="document-reader-scroll"
          {...{ [PAGE_FIELD]: '' }}
          onClick={paging.onClick}
        >
          {/* the width is in em: a larger type keeps the same number of letters in a line */}
          <div
            ref={textBox}
            {...{ [PAGE_FIELD]: '' }}
            className={`mx-auto pb-24 pt-6 ${widthFull ? 'px-10' : 'px-6'}`}
            style={{
              maxWidth: widthFull ? 'none' : 'calc(43.5em * var(--rebox-narrow-scale, 1))',
              fontSize: fontSize === null ? READER_FONT_AUTO_CSS : `${fontSize}px`,
              lineHeight: 1.75,
            }}
            data-width={widthFull ? 'full' : 'column'}
            data-testid="document-reader-text"
            onClick={marksKey ? (e) => void hl.onClick(e) : undefined}
          >
            {body === null ? (
              <Text size="sm" c="chatbox-tertiary">
                {t('Reading the note…')}
              </Text>
            ) : (
              <NoteText id={`reader-${props.id}`} text={body} />
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
