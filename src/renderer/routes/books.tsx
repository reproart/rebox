import { ActionIcon, Button, Flex, Progress, Text, Tooltip } from '@mantine/core'
import { IconBook2, IconMessageCirclePlus, IconTrash } from '@tabler/icons-react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookPlace, BookReader } from '@/components/books/BookReader'
import Page from '@/components/layout/Page'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { books, bookNote, bookProgress, bookQuote, type OpenedBook } from '@/packages/books'
import { saveNoteToCurrentSource } from '@/packages/notes-folder'
import platform from '@/platform'
import * as toastActions from '@/stores/toastActions'
import { type RecentBook, uiStore, useUIStore } from '@/stores/uiStore'

export const Route = createFileRoute('/books')({
  component: BooksPage,
})

function BooksPage() {
  const { t } = useTranslation()
  const recent = useUIStore((s) => s.recentBooks)
  const remember = useUIStore((s) => s.rememberBook)
  const forget = useUIStore((s) => s.forgetBook)
  const navigate = useNavigate()
  const setNewSessionState = useUIStore((s) => s.setNewSessionState)
  const [reading, setReading] = useState<{ book: OpenedBook; start: BookPlace } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const openPath = async (path: string) => {
    setBusy(path)
    try {
      const book = await books.open(path)
      if (book.info.drm) {
        toastActions.add(t('This book is protected (DRM) and cannot be read here.'), 5000)
        return
      }
      const known = uiStore.getState().recentBooks.find((b) => b.path === path)
      const start: BookPlace = known
        ? { chapter: Math.min(known.chapter, book.info.chapters.length - 1), at: known.at }
        : { chapter: 0, at: 0 }
      remember({
        path,
        title: book.info.title || path.split(/[\\/]/).pop() || path,
        author: book.info.author,
        cover: book.info.cover,
        chapter: start.chapter,
        at: start.at,
        progress: known?.progress ?? 0,
        openedAt: Date.now(),
      })
      setReading({ book, start })
    } catch (e) {
      toastActions.add(
        e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e),
        5000
      )
    } finally {
      setBusy(null)
    }
  }
  // a new chat that is about the book: the model gets tools to look in it (see toolsets/book.ts)
  const ask = (path: string, title: string, author: string) => {
    setNewSessionState((prev) => ({ ...prev, book: { path, title, author } }))
    setReading(null)
    void navigate({ to: '/' })
  }
  // a passage selected in the book: asked about in a new chat about the book (quoted in the input, with its source)...
  const askAbout = (passage: string, citation: string) => {
    if (!reading) return
    uiStore.getState().setQuote(bookQuote(passage, citation))
    ask(reading.book.path, reading.book.info.title, reading.book.info.author)
  }
  // ...or kept as a note
  const keepNote = async (markdown: string, citation: string) => {
    try {
      if (await saveNoteToCurrentSource(citation ? bookNote(markdown, citation) : markdown))
        toastActions.add(t('Saved to notes'), 2000)
    } catch (e) {
      toastActions.add(e instanceof Error ? e.message : String(e), 4000)
    }
  }
  const choose = async () => {
    const res = await books.choose()
    if (!res.canceled) await openPath(res.path)
  }

  const onPlace = (place: BookPlace, progress: number) => {
    if (!reading) return
    const entry = uiStore.getState().recentBooks.find((b) => b.path === reading.book.path)
    if (!entry) return
    remember({ ...entry, chapter: place.chapter, at: place.at, progress, openedAt: Date.now() })
  }

  if (platform.type !== 'desktop') {
    return (
      <Page title={t('Books')}>
        <Text size="sm" c="chatbox-tertiary" p="md">
          {t('Books can be read in the desktop app.')}
        </Text>
      </Page>
    )
  }

  return (
    <Page title={t('Books')}>
      <div className="mx-auto w-full max-w-5xl p-md" style={{ padding: 'var(--mantine-spacing-md)' }}>
        <Flex justify="space-between" align="center" gap="xs" mb="md">
          <Text size="xs" c="chatbox-tertiary">
            {t('EPUB books, read here in the reading mode; the place is remembered for each.')}
          </Text>
          <Button
            size="xs"
            leftSection={<ScalableIcon icon={IconBook2} size={14} />}
            onClick={() => void choose()}
            data-testid="open-book"
          >
            {t('Open a book…')}
          </Button>
        </Flex>

        {recent.length === 0 ? (
          <Text size="sm" c="chatbox-tertiary" ta="center" py={48} data-testid="books-empty">
            {t('No books yet. Press "Open a book…" and choose an EPUB file.')}
          </Text>
        ) : (
          <div
            className="grid gap-4"
            style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}
            data-testid="books-grid"
          >
            {recent.map((b) => (
              <BookCard
                key={b.path}
                book={b}
                busy={busy === b.path}
                onOpen={() => void openPath(b.path)}
                onAsk={() => ask(b.path, b.title, b.author)}
                onForget={() => forget(b.path)}
              />
            ))}
          </div>
        )}
      </div>
      {reading && (
        <BookReader
          book={reading.book}
          start={reading.start}
          onPlace={onPlace}
          onClose={() => setReading(null)}
          onAsk={() => ask(reading.book.path, reading.book.info.title, reading.book.info.author)}
          onAskAbout={askAbout}
          onNote={(markdown, citation) => void keepNote(markdown, citation)}
          onSaveText={(text) => void keepNote(text, '')}
        />
      )}
    </Page>
  )
}

function BookCard(props: {
  book: RecentBook
  busy: boolean
  onOpen: () => void
  onAsk: () => void
  onForget: () => void
}) {
  const { t } = useTranslation()
  const { book } = props
  return (
    <div className="group relative flex flex-col gap-1" data-testid="book-card">
      <button
        type="button"
        className="cursor-pointer border-0 bg-transparent p-0 text-left"
        onClick={props.onOpen}
        disabled={props.busy}
        aria-label={book.title}
      >
        {book.cover ? (
          <img
            src={book.cover}
            alt=""
            className="w-full rounded-md border border-solid border-chatbox-border-primary object-cover"
            style={{ aspectRatio: '2 / 3' }}
          />
        ) : (
          <Flex
            align="center"
            justify="center"
            className="w-full rounded-md border border-solid border-chatbox-border-primary bg-chatbox-background-secondary"
            style={{ aspectRatio: '2 / 3' }}
          >
            <ScalableIcon icon={IconBook2} size={36} className="text-chatbox-tertiary" />
          </Flex>
        )}
        <Text size="sm" fw={500} lineClamp={2} mt={6}>
          {book.title}
        </Text>
        {book.author && (
          <Text size="xs" c="chatbox-tertiary" truncate>
            {book.author}
          </Text>
        )}
      </button>
      <Progress value={Math.round(book.progress * 100)} size={3} aria-label={t('Progress') ?? ''} />
      <Text size="xs" c="chatbox-tertiary">
        {book.progress > 0 ? `${Math.round(book.progress * 100)}%` : t('Not started')}
      </Text>
      <Button
        size="compact-xs"
        variant="subtle"
        color="gray"
        leftSection={<ScalableIcon icon={IconMessageCirclePlus} size={13} />}
        onClick={props.onAsk}
        data-testid="book-ask"
      >
        {t('Ask about this book')}
      </Button>
      <Tooltip label={t('Remove from the list')} withArrow openDelay={400}>
        <ActionIcon
          className="absolute right-1 top-1 opacity-0 transition-opacity group-hover:opacity-100"
          variant="filled"
          color="gray"
          size="sm"
          aria-label={t('Remove from the list') ?? ''}
          onClick={props.onForget}
        >
          <ScalableIcon icon={IconTrash} size={13} />
        </ActionIcon>
      </Tooltip>
    </div>
  )
}
