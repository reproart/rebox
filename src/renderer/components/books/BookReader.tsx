import { ActionIcon, Button, Text, TextInput, Tooltip } from '@mantine/core'
import {
  IconArrowLeft,
  IconArrowRight,
  IconChevronDown,
  IconChevronUp,
  IconList,
  IconBookmark,
  IconBookmarkPlus,
  IconHighlight,
  IconMessageCirclePlus,
  IconMinimize,
  IconSearch,
  IconTextDecrease,
  IconTextIncrease,
  IconViewportNarrow,
  IconViewportWide,
  IconX,
} from '@tabler/icons-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { BookSelectionPill } from '@/components/books/BookSelectionPill'
import { useReaderHighlights } from '@/components/books/useReaderHighlights'
import { PAGE_FIELD, PageButtons, useReaderPaging } from '@/components/books/useReaderPaging'
import { NoteText } from '@/components/notes/NoteText'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import WindowControls from '@/components/layout/WindowControls'
import { paint } from '@/components/notes/DocumentReader'
import {
  collectMatches,
  READER_FONT_AUTO_CSS,
  READER_FONT_DEFAULT,
  stepFontSize,
} from '@/components/notes/reader-tools'
import useNeedRoomForWinControls from '@/hooks/useNeedRoomForWinControls'
import { type BookHit, books, bookCitation, bookProgress, highlightsNote, type OpenedBook } from '@/packages/books'
import { getOS } from '@/packages/navigator'
import platform from '@/platform'
import * as toastActions from '@/stores/toastActions'
import { type BookBookmark, type BookHighlight, useUIStore } from '@/stores/uiStore'

/** The place a book is read from: a chapter, how far down it (0–1), or a named place in it */
export interface BookPlace {
  chapter: number
  at: number
  frag?: string
}

/**
 * An EPUB book in the reading mode: the whole window holds its text, one chapter at a time, in the size of type and the
 * width the user chose (the same as for documents). A slim bar stays on top (contents, chapters, size, width, search, the
 * way out). The place is reported as the reader scrolls, so the list of books can go on from it.
 */
export function BookReader(props: {
  book: OpenedBook
  start: BookPlace
  /** the place reached, to remember it */
  onPlace: (place: BookPlace, progress: number) => void
  onClose: () => void
  /** starts a chat about this book */
  onAsk?: () => void
  /** asks about a passage selected in the text: the passage and where it is from */
  onAskAbout?: (passage: string, citation: string) => void
  /** keeps a passage selected in the text as a note */
  onNote?: (markdown: string, citation: string) => void
  /** keeps a text as a note as it is (the highlights of the book) */
  onSaveText?: (text: string) => void
}) {
  const { book, start } = props
  const { t } = useTranslation()
  const { needRoomForMacWindowControls } = useNeedRoomForWinControls()
  const fontSize = useUIStore((s) => s.readerFontSize)
  const setFontSize = useUIStore((s) => s.setReaderFontSize)
  const widthFull = useUIStore((s) => s.readerWidthFull)
  const setWidthFull = useUIStore((s) => s.setReaderWidthFull)
  const chapters = book.info.chapters

  const [place, setPlace] = useState<BookPlace>(start)
  /** the chapter that is open: HTML of an EPUB (made safe in the main process), or the Markdown of a PDF */
  const [content, setContent] = useState<{ html: string; markdown?: string } | null>(null)
  // what the effects below watch for a new chapter or a changed text
  const html = content === null ? null : (content.markdown ?? content.html)
  const [error, setError] = useState<string | null>(null)
  // the highlights and bookmarks of this book
  const marks = useUIStore((s) => s.bookMarks[book.path])
  const addHighlight = useUIStore((s) => s.addBookHighlight)
  const removeHighlight = useUIStore((s) => s.removeBookHighlight)
  const setHighlightNote = useUIStore((s) => s.setBookHighlightNote)
  const addBookmark = useUIStore((s) => s.addBookBookmark)
  const removeBookmark = useUIStore((s) => s.removeBookBookmark)
  const [tocOpen, setTocOpen] = useState(false)
  const [tocTab, setTocTab] = useState<'contents' | 'marks'>('contents')
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<BookHit[] | null>(null)
  const [searching, setSearching] = useState(false)
  /** the words marked in the chapter that is open */
  const [marked, setMarked] = useState('')
  const [matches, setMatches] = useState<Range[]>([])
  const [current, setCurrent] = useState(0)
  const scroller = useRef<HTMLDivElement>(null)
  const textBox = useRef<HTMLDivElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const pending = useRef<BookPlace | null>(start)
  const cache = useRef(new Map<number, { html: string; markdown?: string }>())

  const loadChapter = useCallback(
    async (index: number) => {
      const hit = cache.current.get(index)
      if (hit !== undefined) return hit
      const res = await books.chapter(book.id, index)
      const made = { html: res.html, ...(res.markdown !== undefined ? { markdown: res.markdown } : {}) }
      cache.current.set(index, made)
      // a few chapters are kept, the others are read again when needed
      while (cache.current.size > 4) cache.current.delete(cache.current.keys().next().value as number)
      return made
    },
    [book.id]
  )

  // the chapter that is open: read, shown, and the next one made ready
  const index = place.chapter
  // biome-ignore lint/correctness/useExhaustiveDependencies: a chapter is read when it changes
  useEffect(() => {
    let alive = true
    setContent(null)
    setError(null)
    loadChapter(index)
      .then((c) => alive && setContent(c))
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)))
    if (index + 1 < chapters.length) void loadChapter(index + 1).catch(() => undefined)
    return () => {
      alive = false
    }
  }, [index, book.id])

  const at = () => {
    const el = scroller.current
    if (!el || el.scrollHeight <= el.clientHeight) return 0
    return el.scrollTop / (el.scrollHeight - el.clientHeight)
  }
  const goToFraction = (fraction: number) => {
    const el = scroller.current
    if (el) el.scrollTop = fraction * Math.max(0, el.scrollHeight - el.clientHeight)
  }
  const scrollToFrag = (frag: string): boolean => {
    // a place of a PDF is a heading: found by its words; a place of an EPUB is an id (the ones that are kept are letters,
    // digits and `_:.-`, so no quote can break the selector)
    const el = frag.startsWith('h:')
      ? Array.from(textBox.current?.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6') ?? []).find(
          (h) => (h.textContent ?? '').replace(/\s+/g, ' ').trim() === frag.slice(2)
        )
      : textBox.current?.querySelector<HTMLElement>(`[id="bk-${frag.replace(/["\\]/g, '')}"]`)
    const box = scroller.current
    if (!el || !box) return false
    box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - 16
    return true
  }

  // once the chapter is drawn: the place that was asked for (a named one, or how far down), else the top
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the text arrives
  useLayoutEffect(() => {
    if (html === null) return
    const wanted = pending.current
    pending.current = null
    if (wanted?.frag && scrollToFrag(wanted.frag)) return
    goToFraction(wanted?.at ?? 0)
  }, [html])

  // the place is reported while the reader scrolls (and when a chapter opens). The receiver is kept in a ref: it is made
  // anew on every draw of the page around the reader, and reporting again for that would save the place without end
  const onPlace = useRef(props.onPlace)
  onPlace.current = props.onPlace
  /** how far down the chapter the reader has got: for the percent in the bar */
  const [reached, setReached] = useState<BookPlace>(start)
  const reported = useRef<ReturnType<typeof setTimeout> | null>(null)
  const report = useCallback(() => {
    if (reported.current) clearTimeout(reported.current)
    reported.current = setTimeout(() => {
      const here = at()
      setReached({ chapter: index, at: here })
      onPlace.current({ chapter: index, at: here }, bookProgress(chapters, index, here))
    }, 400)
    // biome-ignore lint/correctness/useExhaustiveDependencies: `at` reads the element
  }, [index, chapters])
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    el.addEventListener('scroll', report, { passive: true })
    return () => el.removeEventListener('scroll', report)
  }, [report])
  useEffect(() => {
    if (html !== null) report()
  }, [html, report])
  useEffect(
    () => () => {
      if (reported.current) clearTimeout(reported.current)
    },
    []
  )

  /** goes to a bookmark: its chapter, and how far down it */
  const goToBookmark = (b: BookBookmark) => {
    if (b.chapter === index) {
      goToFraction(b.at)
      return
    }
    pending.current = { chapter: b.chapter, at: b.at }
    setPlace({ chapter: b.chapter, at: b.at })
  }
  /** goes to a highlight: its chapter, and the words in it */
  const goToHighlight = (h: BookHighlight) => {
    if (h.chapter !== index) {
      pending.current = { chapter: h.chapter, at: 0 }
      setPlace({ chapter: h.chapter, at: 0 })
    }
    // now when the chapter is open, else once it is drawn
    hl.focus(h.id)
  }

  /** the place of the search hit that was chosen, in its chapter: that one is marked once the chapter is drawn */
  const wantMatch = useRef<number | null>(null)
  const open = (chapter: number, frag?: string, nth?: number) => {
    wantMatch.current = nth ?? null
    if (chapter < 0 || chapter >= chapters.length) return
    if (chapter === index) {
      // the chapter is open already: a hit in it moves the mark, a link or the contents move the text
      if (nth !== undefined) {
        wantMatch.current = null
        setCurrent(Math.min(nth, Math.max(0, matches.length - 1)))
      } else if (frag) scrollToFrag(frag)
      else goToFraction(0)
      return
    }
    pending.current = { chapter, at: 0, ...(frag ? { frag } : {}) }
    setPlace({ chapter, at: 0, ...(frag ? { frag } : {}) })
  }

  // ---- highlights: found again in each chapter as it is drawn, painted by the browser, given notes by a click
  const chapterHighlights = useMemo(
    () => (marks?.highlights ?? []).filter((h) => h.chapter === index),
    [marks?.highlights, index]
  )
  const hl = useReaderHighlights({
    root: textBox,
    scroller,
    highlights: chapterHighlights,
    redrawKey: `${html}|${fontSize}|${widthFull}`,
    onAdd: (anchor) =>
      addHighlight(book.path, { id: crypto.randomUUID(), chapter: index, createdAt: Date.now(), ...anchor }),
    onRemove: (id) => removeHighlight(book.path, id),
    onNote: (id, note) => setHighlightNote(book.path, id, note),
  })

  /** a bookmark at the place where the reader is: with the words that stand there, to tell it by */
  const bookmarkHere = () => {
    const root = textBox.current
    const box = scroller.current
    const here = at()
    if (marks?.bookmarks.some((b) => b.chapter === index && Math.abs(b.at - here) < 0.004)) {
      toastActions.add(t('There is a bookmark here already.'), 2000)
      return
    }
    let label = ''
    if (root && box) {
      const top = box.getBoundingClientRect().top + 24
      const first = Array.from(root.querySelectorAll<HTMLElement>('p, li, h1, h2, h3, h4, blockquote')).find(
        (el) => el.getBoundingClientRect().bottom > top && (el.textContent ?? '').trim()
      )
      label = (first?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
    }
    addBookmark(book.path, { id: crypto.randomUUID(), chapter: index, at: here, label, createdAt: Date.now() })
    toastActions.add(t('Bookmark added'), 1500)
  }

  // links of the book lead to its places, links of the web to the browser
  const onTextClick = (e: React.MouseEvent) => {
    // a click on a highlight (and not the end of a selection) opens its menu
    if (hl.onClick(e)) return
    const a = (e.target as HTMLElement).closest('a')
    if (!a) return
    e.preventDefault()
    const href = a.getAttribute('href')
    if (a.hasAttribute('data-ext') && href) {
      void platform.openLink(href)
      return
    }
    const chapter = a.getAttribute('data-chapter')
    const frag = a.getAttribute('data-frag') ?? undefined
    if (chapter !== null) open(Number(chapter), frag)
    else if (frag) scrollToFrag(frag)
  }

  // ---- the size of type and the width: as for documents
  const keepAt = useRef<number | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs after the size or the width changed
  useLayoutEffect(() => {
    if (keepAt.current === null) return
    goToFraction(keepAt.current)
    keepAt.current = null
  }, [fontSize, widthFull])
  const changeFont = (size: number | null) => {
    if (size === fontSize) return
    keepAt.current = at()
    setFontSize(size)
  }
  const stepFont = (dir: -1 | 1) => {
    const drawn = textBox.current ? Number.parseFloat(getComputedStyle(textBox.current).fontSize) : Number.NaN
    changeFont(stepFontSize(fontSize ?? (Number.isFinite(drawn) ? drawn : READER_FONT_DEFAULT), dir))
  }
  const toggleWidth = () => {
    keepAt.current = at()
    setWidthFull(!widthFull)
  }

  // ---- the search through the whole book, and the words marked in the open chapter
  const runSearch = async () => {
    const q = query.trim()
    if (!q) return
    setSearching(true)
    try {
      setHits(await books.search(book.id, q))
      setMarked(q)
    } catch (e) {
      toastActions.add(e instanceof Error ? e.message : String(e), 4000)
    } finally {
      setSearching(false)
    }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: the words are looked for again in each chapter drawn
  useEffect(() => {
    const found = marked && searchOpen && textBox.current ? collectMatches(textBox.current, marked) : []
    setMatches(found)
    setCurrent(Math.min(wantMatch.current ?? 0, Math.max(0, found.length - 1)))
    wantMatch.current = null
  }, [marked, searchOpen, html, fontSize])
  // biome-ignore lint/correctness/useExhaustiveDependencies: `current` moves the mark
  useEffect(() => {
    paint(matches, matches[current])
    const range = matches[current]
    const box = scroller.current
    if (range && box && !pending.current) {
      const rect = range.getBoundingClientRect()
      const view = box.getBoundingClientRect()
      if (rect.top < view.top + 40 || rect.bottom > view.bottom - 40)
        box.scrollTop += rect.top - view.top - view.height / 3
    }
  }, [matches, current])
  useEffect(() => () => paint([], undefined), [])
  const stepMatch = (d: 1 | -1) => matches.length > 0 && setCurrent((c) => (c + d + matches.length) % matches.length)
  const closeSearch = () => {
    setSearchOpen(false)
    setQuery('')
    setHits(null)
    setMarked('')
  }
  const openSearch = () => {
    setSearchOpen(true)
    setTimeout(() => {
      searchInput.current?.focus()
      searchInput.current?.select()
    }, 0)
  }

  // ---- pages: a click on the empty field, Page Down and Page Up; past the end of a chapter the next one begins
  const paging = useReaderPaging({
    scroller,
    text: textBox,
    blocked: tocOpen || searchOpen || hl.menuOpen,
    onEnd: () => open(index + 1),
    onStart: () => {
      // back from the top of a chapter: the end of the one before
      if (index <= 0) return
      pending.current = { chapter: index - 1, at: 1 }
      setPlace({ chapter: index - 1, at: 1 })
    },
  })
  // the keys of the page work from the start: the text area has the focus
  useEffect(() => {
    scroller.current?.focus({ preventScroll: true })
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: the handlers are the latest ones each time
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = getOS() === 'Mac' ? e.metaKey : e.ctrlKey
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (hl.menuOpen) hl.closeMenu()
        else if (searchOpen) closeSearch()
        else if (tocOpen) setTocOpen(false)
        else props.onClose()
        return
      }
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        e.stopPropagation()
        bookmarkHere()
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
        paging.turn(e.key === 'ArrowDown' ? 1 : -1, e.repeat)
        return
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        open(index - 1)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        open(index + 1)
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

  const progress = bookProgress(chapters, index, reached.chapter === index ? reached.at : place.at)
  const activeToc = (() => {
    let found = 0
    book.info.toc.forEach((e, i) => {
      if (e.chapter <= index) found = i
    })
    return found
  })()
  const chapterTitle = chapters[index]?.title || ''

  return createPortal(
    <div
      className="fixed inset-0 z-[1000] flex flex-col bg-chatbox-background-primary"
      data-testid="book-reader"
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
            { on: tocOpen && tocTab === 'contents' }
          )}
          {tool(
            t('Bookmarks and highlights'),
            IconBookmark,
            () => {
              setTocTab('marks')
              setTocOpen(!tocOpen || tocTab !== 'marks')
            },
            { on: tocOpen && tocTab === 'marks' }
          )}
          {tool(t('Previous chapter'), IconArrowLeft, () => open(index - 1), { enabled: index > 0 })}
          {tool(t('Next chapter'), IconArrowRight, () => open(index + 1), { enabled: index + 1 < chapters.length })}
        </div>
        <Text
          size="sm"
          c="chatbox-tertiary"
          truncate
          flex={1}
          ta="center"
          px="md"
          title={`${book.info.title} — ${chapterTitle}`}
        >
          {book.info.title}
          {chapterTitle ? ` · ${chapterTitle}` : ''}
        </Text>
        <Text size="xs" c="chatbox-tertiary" mr="xs" data-testid="book-progress">
          {Math.round(progress * 100)}%
        </Text>
        <div className="flex flex-none items-center">
          {tool(`${t('Smaller text')} · ${fontSize ?? t('Auto')}`, IconTextDecrease, () => stepFont(-1))}
          {tool(`${t('Larger text')} · ${fontSize ?? t('Auto')}`, IconTextIncrease, () => stepFont(1))}
          {fontSize !== null && (
            <Button
              className="controls"
              size="compact-xs"
              variant="subtle"
              color="gray"
              onClick={() => changeFont(null)}
            >
              {t('Auto')}
            </Button>
          )}
          {tool(
            widthFull ? t('Column of a comfortable width') : t('Full width of the window'),
            widthFull ? IconViewportNarrow : IconViewportWide,
            toggleWidth
          )}
          {tool(t('Add a bookmark here'), IconBookmarkPlus, bookmarkHere)}
          {props.onAsk && tool(t('Ask about this book'), IconMessageCirclePlus, props.onAsk)}
          {tool(t('Search in the book'), IconSearch, () => (searchOpen ? closeSearch() : openSearch()), {
            on: searchOpen,
          })}
          <Tooltip label={`${t('Leave the reading mode')} · Esc`} withArrow openDelay={400}>
            <ActionIcon
              className="controls"
              variant="subtle"
              color="chatbox-tertiary"
              size="md"
              aria-label={t('Leave the reading mode')}
              data-testid="book-reader-exit"
              onClick={props.onClose}
            >
              <ScalableIcon icon={IconMinimize} size={16} />
            </ActionIcon>
          </Tooltip>
        </div>
        <WindowControls className="-mr-4 ml-2" />
      </div>

      <div className="relative min-h-0 flex-1">
        {tocOpen && (
          <nav
            className="absolute bottom-0 left-0 top-0 z-10 w-80 max-w-[80%] overflow-y-auto border-0 border-r border-solid border-chatbox-border-primary bg-chatbox-background-primary py-2"
            data-testid="book-contents"
            aria-label={tocTab === 'marks' ? (t('Bookmarks and highlights') ?? '') : (t('Contents') ?? 'Contents')}
          >
            {tocTab === 'contents' &&
              book.info.toc.map((entry, i) => (
                <button
                  // biome-ignore lint/suspicious/noArrayIndexKey: the same title can repeat
                  key={i}
                  type="button"
                  data-active={i === activeToc ? 'true' : undefined}
                  title={entry.title}
                  className={`block w-full cursor-pointer truncate border-0 bg-transparent py-1 pr-3 text-left text-[13px] hover:bg-chatbox-background-secondary ${i === activeToc ? 'font-semibold text-[var(--chatbox-tint-brand)]' : 'text-chatbox-primary'}`}
                  style={{ paddingLeft: 16 + (entry.level - 1) * 14 }}
                  onClick={() => {
                    open(entry.chapter, entry.frag)
                    setTocOpen(false)
                  }}
                >
                  {entry.title}
                </button>
              ))}
            {tocTab === 'marks' && (
              <div data-testid="book-marks">
                {!marks || (marks.bookmarks.length === 0 && marks.highlights.length === 0) ? (
                  <Text size="xs" c="chatbox-tertiary" px="md" py="sm">
                    {t(
                      'No bookmarks or highlights yet. Select words to highlight them; the bookmark button keeps a place.'
                    )}
                  </Text>
                ) : (
                  <>
                    {[...marks.bookmarks]
                      .sort((a, b) => a.chapter - b.chapter || a.at - b.at)
                      .map((b) => (
                        <div key={b.id} className="group flex items-start gap-1 pr-2" data-testid="book-bookmark">
                          <button
                            type="button"
                            className="block min-w-0 flex-1 cursor-pointer border-0 bg-transparent px-4 py-1.5 text-left hover:bg-chatbox-background-secondary"
                            onClick={() => {
                              goToBookmark(b)
                              setTocOpen(false)
                            }}
                          >
                            <Text size="xs" c="chatbox-tertiary" truncate>
                              <IconBookmark size={11} style={{ verticalAlign: '-1px' }} />{' '}
                              {chapters[b.chapter]?.title || `${b.chapter + 1}`} · {Math.round(b.at * 100)}%
                            </Text>
                            <Text size="xs" lineClamp={2}>
                              {b.label || '…'}
                            </Text>
                          </button>
                          <ActionIcon
                            variant="subtle"
                            size="xs"
                            mt={6}
                            color="chatbox-tertiary"
                            aria-label={t('Remove') ?? ''}
                            onClick={() => removeBookmark(book.path, b.id)}
                          >
                            <ScalableIcon icon={IconX} size={12} />
                          </ActionIcon>
                        </div>
                      ))}
                    {[...marks.highlights]
                      .sort((a, b) => a.chapter - b.chapter)
                      .map((h) => (
                        <div key={h.id} className="group flex items-start gap-1 pr-2" data-testid="book-highlight-item">
                          <button
                            type="button"
                            className="block min-w-0 flex-1 cursor-pointer border-0 bg-transparent px-4 py-1.5 text-left hover:bg-chatbox-background-secondary"
                            onClick={() => {
                              goToHighlight(h)
                              setTocOpen(false)
                            }}
                          >
                            <Text size="xs" c="chatbox-tertiary" truncate>
                              <IconHighlight size={11} style={{ verticalAlign: '-1px' }} />{' '}
                              {chapters[h.chapter]?.title || `${h.chapter + 1}`}
                            </Text>
                            <Text size="xs" lineClamp={3}>
                              {h.text}
                            </Text>
                            {h.note && (
                              <Text
                                size="xs"
                                c="chatbox-tertiary"
                                fs="italic"
                                lineClamp={3}
                                data-testid="book-highlight-note-text"
                              >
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
                            onClick={() => removeHighlight(book.path, h.id)}
                          >
                            <ScalableIcon icon={IconX} size={12} />
                          </ActionIcon>
                        </div>
                      ))}
                    {props.onSaveText && marks.highlights.length > 0 && (
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        mx="md"
                        my="xs"
                        data-testid="book-highlights-note"
                        onClick={() => props.onSaveText?.(highlightsNote(book.info, chapters, marks.highlights))}
                      >
                        {t('Keep the highlights as a note')}
                      </Button>
                    )}
                  </>
                )}
              </div>
            )}
          </nav>
        )}

        {searchOpen && (
          <div
            className="absolute right-6 top-2 z-20 flex max-h-[70%] w-[360px] max-w-[90%] flex-col rounded-md border border-solid border-chatbox-border-primary bg-chatbox-background-primary p-1 shadow-md"
            data-testid="book-search"
          >
            <div className="flex flex-none items-center gap-1">
              <TextInput
                ref={searchInput}
                size="xs"
                flex={1}
                value={query}
                placeholder={t('Search in the book') ?? ''}
                aria-label={t('Search in the book') ?? 'Search'}
                onChange={(e) => setQuery(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if (hits !== null && marked === query.trim() && matches.length > 0) stepMatch(e.shiftKey ? -1 : 1)
                    else void runSearch()
                  }
                }}
              />
              <Text size="xs" c="chatbox-tertiary" miw={48} ta="center" data-testid="book-search-count">
                {searching
                  ? '…'
                  : hits === null
                    ? ''
                    : hits.length === 0
                      ? t('No matches')
                      : `${hits.length}${hits.length >= 50 ? '+' : ''}`}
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
            {hits && hits.length > 0 && (
              <div className="mt-1 min-h-0 flex-1 overflow-y-auto" data-testid="book-hits">
                {hits.map((hit, i) => (
                  <button
                    // biome-ignore lint/suspicious/noArrayIndexKey: hits have no id
                    key={i}
                    type="button"
                    className="block w-full cursor-pointer border-0 bg-transparent px-2 py-1.5 text-left hover:bg-chatbox-background-secondary"
                    onClick={() => open(hit.chapter, undefined, hit.nth)}
                  >
                    <Text size="xs" c="chatbox-tertiary" truncate>
                      {hit.chapterTitle || `${hit.chapter + 1}`}
                    </Text>
                    <Text size="xs" lineClamp={2}>
                      {hit.snippet}
                    </Text>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {(props.onAskAbout || props.onNote) && (
          <BookSelectionPill
            onHighlight={hl.highlightSelection}
            onAsk={(sel) => props.onAskAbout?.(sel.text, bookCitation(book.info, index + 1, chapterTitle))}
            onNote={(sel) => props.onNote?.(sel.markdown, bookCitation(book.info, index + 1, chapterTitle))}
          />
        )}
        {hl.menu}
        {paging.enabled && <PageButtons onTurn={paging.turn} />}
        <div
          ref={scroller}
          tabIndex={-1}
          className="h-full overflow-y-auto outline-none"
          data-testid="book-scroll"
          {...{ [PAGE_FIELD]: '' }}
          onClick={paging.onClick}
        >
          <div
            {...{ [PAGE_FIELD]: '' }}
            className={`mx-auto pb-24 pt-6 ${widthFull ? 'px-10' : 'px-6'}`}
            style={{
              maxWidth: widthFull ? 'none' : 'calc(43.5em * var(--rebox-narrow-scale, 1))',
              fontSize: fontSize === null ? READER_FONT_AUTO_CSS : `${fontSize}px`,
              lineHeight: 1.75,
            }}
            data-width={widthFull ? 'full' : 'column'}
          >
            {error ? (
              <Text size="sm" c="red" data-testid="book-error">
                {error}
              </Text>
            ) : html === null ? (
              <Text size="sm" c="chatbox-tertiary">
                {t('Reading the chapter…')}
              </Text>
            ) : (
              <>
                {content?.markdown !== undefined ? (
                  // a PDF: its Markdown, drawn like any text of the app
                  // biome-ignore lint/a11y/useKeyWithClickEvents: a click is delegated
                  <div ref={textBox} className="book-text msg-content" data-testid="book-text" onClick={onTextClick}>
                    <NoteText id={`book-${book.id}-${index}`} text={pdfText(content.markdown)} />
                  </div>
                ) : (
                  <>
                    {/* the chapter is made safe in the main process (see main/books/chapter-html.ts) */}
                    {/* biome-ignore lint/a11y/useKeyWithClickEvents: links are real anchors; a click is delegated */}
                    <div
                      ref={textBox}
                      className="book-text msg-content"
                      data-testid="book-text"
                      onClick={onTextClick}
                      // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitised by the main process
                      dangerouslySetInnerHTML={{ __html: content?.html ?? '' }}
                    />
                  </>
                )}
                <div className="mt-12 flex items-center justify-between gap-2">
                  <Button
                    variant="subtle"
                    color="gray"
                    size="xs"
                    disabled={index === 0}
                    onClick={() => open(index - 1)}
                  >
                    ← {t('Previous chapter')}
                  </Button>
                  <Text size="xs" c="chatbox-tertiary">
                    {index + 1} / {chapters.length}
                  </Text>
                  <Button
                    variant="light"
                    size="xs"
                    disabled={index + 1 >= chapters.length}
                    data-testid="book-next"
                    onClick={() => open(index + 1)}
                  >
                    {t('Next chapter')} →
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}

/** The page marks of a PDF's Markdown (`[page 3]`) as quiet lines between the pages */
function pdfText(markdown: string): string {
  return markdown.replace(/^\[page (\d+)\]$/gm, '*— $1 —*')
}
