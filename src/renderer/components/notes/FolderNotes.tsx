import { ActionIcon, Flex, Loader, ScrollArea, Text, Tooltip } from '@mantine/core'
import { fragmentKind, promptText, toggleTaskLine } from '@shared/fragments'
import { documentMarksKey } from '@shared/highlight-context'
import { appendTags } from '@shared/note-ai'
import { editAboveAnnotations } from '@shared/note-links'
import type { FolderNote, FolderNoteFound, FolderNoteList } from '@shared/notes-folder'
import { IconFileText, IconRefresh, IconSparkles } from '@tabler/icons-react'
import { useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { turnPage } from '@/components/books/useReaderPaging'
import { formatSelectionQuote } from '@/components/chat/SelectionReply'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import Page from '@/components/layout/Page'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { pageKey } from '@/hooks/useViewPaging'
import { copyToClipboard, getOS } from '@/packages/navigator'
import { notesFolder } from '@/packages/notes-folder'
import { useNoteAi } from '@/packages/note-ai/useNoteAi'
import { useSettingsStore } from '@/stores/settingsStore'
import * as toastActions from '@/stores/toastActions'
import { useUIStore } from '@/stores/uiStore'
import { DocumentReader } from './DocumentReader'
import { FolderNotePane } from './FolderNotePane'
import { NoteEditor } from './NoteEditor'
import { useRelatedNotes } from './NoteRelations'
import { NotesControls, NotesTitle, useChosenTagList } from './NotesChrome'

const EMPTY: FolderNoteList = { notes: [], total: 0, truncated: false, tags: [] }

/**
 * The notes of the chosen folder (an iA Writer library, any folder of .md/.txt files): the files in a list on the
 * left, one name to a line, and the note that was chosen, whole, on the right. The list is made by the main process,
 * which reads the files (a big folder takes a while, which the page says); the page holds only the names and the
 * start of each file, and reads a note when it is opened.
 */
export function FolderNotes({
  open,
  at,
}: {
  /** the file to open at once; the same one is opened again when `at` changes */
  open?: string
  at?: number
} = {}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const ai = useNoteAi()
  const isSmallScreen = useIsSmallScreen()
  const folder = useSettingsStore((s) => s.notesFolder) ?? ''
  const tagFilter = useUIStore((s) => s.tagFilter)
  const setQuote = useUIStore((s) => s.setQuote)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [debounced, setDebounced] = useState('')
  const [data, setData] = useState<FolderNoteList>(EMPTY)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** the search compares the meaning too (the embedding model), not only the words */
  const [byMeaning, setByMeaning] = useState(false)
  const [found, setFound] = useState<Map<string, FolderNoteFound>>(new Map())
  const [searchMode, setSearchMode] = useState<'meaning' | 'words' | null>(null)
  /** the note that is open on the right, and its whole text (null while it is read) */
  const [selected, setSelected] = useState<FolderNote | null>(null)
  /** the notes that links were followed from, the last one at the end; a choice in the list starts over */
  const [trail, setTrail] = useState<string[]>([])
  const related = useRelatedNotes(selected)
  const selectedId = useRef<string | undefined>(undefined)
  selectedId.current = selected?.id
  const [text, setText] = useState<{ id: string; mtimeMs: number; text: string } | null>(null)
  /** the note the editor is open on: 'new', or a note read in full (with the time it had when it was read) */
  const [editing, setEditing] = useState<'new' | { id: string; text: string; mtimeMs: number } | null>(null)
  const requestRef = useRef(0)
  /** the reading mode (see DocumentReader) is on, and how far down the text it starts (0–1) */
  const [reading, setReading] = useState<{ startAt: number } | null>(null)
  const paneViewport = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), 200)
    return () => clearTimeout(timer)
  }, [query])

  const report = (e: unknown) => toastActions.add(e instanceof Error ? e.message : String(e), 4000)

  const refresh = useCallback(async () => {
    const mine = ++requestRef.current
    setBusy(true)
    try {
      const meaning = byMeaning && debounced.trim() !== ''
      // by meaning: the notes come ordered by how well their parts match; the tag list is that of the whole folder
      const [list, search] = await Promise.all([
        notesFolder.list(meaning ? '' : debounced, meaning ? [] : tagFilter),
        meaning ? notesFolder.search(debounced, tagFilter, 50) : Promise.resolve(null),
      ])
      if (mine !== requestRef.current) return
      if (search) {
        setData({ ...list, notes: search.results.map((r) => r.note), total: search.results.length })
        setFound(new Map(search.results.map((r) => [r.note.id, r])))
        setSearchMode(search.mode)
      } else {
        setData(list)
        setFound(new Map())
        setSearchMode(null)
      }
      // the open note follows its file: a change outside shows at once, a note that is gone closes
      const openId = selectedId.current
      if (openId) {
        // one opened by a link may be outside the list (a search, a tag, the limit)
        const now =
          list.notes.find((n) => n.id === openId) ?? (list.total === 0 ? null : await notesFolder.entry(openId))
        if (mine !== requestRef.current) return
        setSelected((cur) => (cur?.id === openId ? now : cur))
      }
      setError(null)
    } catch (e) {
      if (mine === requestRef.current) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (mine === requestRef.current) {
        setLoaded(true)
        setBusy(false)
      }
    }
  }, [debounced, tagFilter, byMeaning])

  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder is a reason to read the list again
  useEffect(() => {
    void refresh()
  }, [refresh, folder])

  // biome-ignore lint/correctness/useExhaustiveDependencies: `at` asks for the same file again
  useEffect(() => {
    if (!open) return
    let alive = true
    notesFolder
      .list('', [])
      .then((list) => {
        const note = list.notes.find((n) => n.id === open)
        if (alive && note) setSelected(note)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [open, at])

  // the files change outside the app (iA Writer, a sync): the list is read again when the window comes back
  useEffect(() => {
    const onFocus = () => void refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])

  // the text of the open note, read when it is opened and again when the file changed
  const openId = selected?.id
  const openTime = selected?.mtimeMs
  useEffect(() => {
    if (!openId || openTime === undefined) return
    let alive = true
    notesFolder
      .read(openId)
      .then((r) => alive && setText({ id: openId, mtimeMs: r.mtimeMs, text: r.text }))
      .catch((e) => alive && report(e))
    return () => {
      alive = false
    }
  }, [openId, openTime])

  const tagList = useChosenTagList(data.tags)

  /** a note chosen in the list (or by its order), not by a link */
  const choose = (note: FolderNote | null) => {
    setTrail([])
    setSelected(note)
  }
  const follow = async (id: string, nextTrail: string[]) => {
    try {
      const note = await notesFolder.entry(id)
      if (!note) {
        toastActions.add(t('This note is no longer there.'), 3000)
        void refresh()
        return
      }
      setTrail(nextTrail)
      setSelected(note)
    } catch (e) {
      report(e)
    }
  }

  const openEditor = async (note: FolderNote) => {
    try {
      const { text: body, mtimeMs } = await notesFolder.read(note.id)
      setEditing({ id: note.id, text: body, mtimeMs })
    } catch (e) {
      report(e)
    }
  }

  const save = async (body: string) => {
    try {
      if (editing === 'new') {
        if (body.trim()) {
          const id = await notesFolder.create(body.replace(/\r\n?/g, '\n').trim())
          const entry = await notesFolder.list('', []).then((l) => l.notes.find((n) => n.id === id) ?? null)
          if (entry) setSelected(entry)
        }
      } else if (editing) {
        let res = await notesFolder.write(editing.id, body, editing.mtimeMs)
        if (!res.ok) {
          // the file was saved elsewhere meanwhile: the user decides
          if (
            !window.confirm(
              t('This note was changed outside Rebox while you edited it. Overwrite it with your text?') ?? ''
            )
          ) {
            return
          }
          res = await notesFolder.write(editing.id, body)
        }
      }
      setEditing(null)
      void refresh()
    } catch (e) {
      report(e)
    }
  }

  const paneAt = () => {
    const el = paneViewport.current
    if (!el || el.scrollHeight <= el.clientHeight) return 0
    return el.scrollTop / (el.scrollHeight - el.clientHeight)
  }
  const startReading = () => {
    if (selected) setReading({ startAt: paneAt() })
  }
  const stopReading = (at: number) => {
    setReading(null)
    // the page under the reader is put at the same place of the text, once it is drawn again
    requestAnimationFrame(() => {
      const el = paneViewport.current
      if (el) el.scrollTop = at * Math.max(0, el.scrollHeight - el.clientHeight)
    })
  }
  // the reading mode of the open document: Ctrl/Cmd+Shift+R (the reader itself ends it with the same keys)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the handler is the latest one each time
  useEffect(() => {
    if (reading || !selected || editing) return
    const onKey = (e: KeyboardEvent) => {
      const mod = getOS() === 'Mac' ? e.metaKey : e.ctrlKey
      if (mod && e.shiftKey && !e.altKey && e.code === 'KeyR') {
        e.preventDefault()
        startReading()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  // up and down: in the list they open the document above or below, over the text they turn its pages; which of the two
  // is said by where the last click was
  const area = useRef<'list' | 'pane'>('list')
  const listBox = useRef<HTMLDivElement>(null)
  const movedByKeys = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the handler is the latest one each time
  useEffect(() => {
    if (reading || editing) return
    const onKey = (e: KeyboardEvent) => {
      const direction = pageKey(e)
      if (!direction) return
      // on a narrow screen an open document hides the list
      if (selected && (isSmallScreen || area.current === 'pane')) {
        const el = paneViewport.current
        if (!el) return
        e.preventDefault()
        turnPage(el, direction)
        return
      }
      if (!data.notes.length) return
      e.preventDefault()
      const at = selected ? data.notes.findIndex((n) => n.id === selected.id) : -1
      const next = data.notes[at < 0 ? 0 : at + direction]
      if (!next) return
      movedByKeys.current = true
      choose(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  // the row chosen with the arrows is kept in sight
  useEffect(() => {
    if (!movedByKeys.current || !selected?.id) return
    movedByKeys.current = false
    listBox.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected?.id])
  // the document before and after the open one, in the order of the list
  const openIndex = selected ? data.notes.findIndex((n) => n.id === selected.id) : -1
  const stepTo = (d: -1 | 1) => {
    const next = data.notes[openIndex + d]
    if (!next) return
    choose(next)
    setReading({ startAt: 0 })
  }

  const title = <NotesTitle onNew={() => setEditing('new')} />
  const controls = (
    <NotesControls
      query={query}
      setQuery={setQuery}
      searching={searching}
      setSearching={setSearching}
      tagList={tagList}
      extra={
        <>
          <Tooltip label={t('Search by meaning')} withArrow>
            <ActionIcon
              variant={byMeaning ? 'light' : 'subtle'}
              size={26}
              color={byMeaning ? undefined : 'chatbox-tertiary'}
              aria-label={t('Search by meaning') ?? 'Search by meaning'}
              aria-pressed={byMeaning}
              onClick={() => {
                setByMeaning(!byMeaning)
                if (!byMeaning) setSearching(true)
              }}
            >
              <ScalableIcon icon={IconSparkles} size={18} strokeWidth={1.5} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t('Refresh')} withArrow>
            <ActionIcon
              variant="subtle"
              size={26}
              color="chatbox-tertiary"
              aria-label={t('Refresh') ?? 'Refresh'}
              onClick={() => void refresh()}
            >
              <ScalableIcon icon={IconRefresh} size={18} strokeWidth={1.5} />
            </ActionIcon>
          </Tooltip>
        </>
      }
    />
  )

  if (editing) {
    return (
      <Page title={t('Notes')}>
        <NoteEditor
          key={editing === 'new' ? 'new' : editing.id}
          initial={editing === 'new' ? '' : editing.text}
          ai={ai}
          title={
            <Text
              size="sm"
              c={editing === 'new' ? undefined : 'chatbox-tertiary'}
              fw={editing === 'new' ? 500 : undefined}
              truncate
            >
              {editing === 'new' ? t('New note') : editing.id}
            </Text>
          }
          onSave={(body) => void save(body)}
          onCancel={() => setEditing(null)}
        />
      </Page>
    )
  }

  const openText = selected && text && text.id === selected.id ? text.text : null
  const showList = !(isSmallScreen && selected)
  const showPane = !isSmallScreen || !!selected

  const list = error ? (
    <Text c="red" size="sm" ta="center" py="xl" px="md" data-testid="folder-notes-error">
      {error}
    </Text>
  ) : !loaded ? (
    // the first reading of a big folder takes a while: say so
    <Flex direction="column" align="center" gap="xs" py={48} px="md" data-testid="folder-notes-loading">
      <Loader size="sm" />
      <Text size="sm" c="chatbox-tertiary" ta="center">
        {t('Please wait: the list of notes is being made…')}
      </Text>
    </Flex>
  ) : data.total === 0 ? (
    <Text c="chatbox-tertiary" size="sm" ta="center" py="xl" px="md">
      {query.trim() || tagFilter.length > 0
        ? t('No note matches.')
        : t('No notes in this folder yet. Press "+" to write the first one.')}
    </Text>
  ) : (
    <>
      {data.notes.map((note) => {
        const hit = found.get(note.id)
        const active = selected?.id === note.id
        return (
          <button
            key={note.id}
            type="button"
            data-testid="folder-note-row"
            data-active={active ? 'true' : undefined}
            title={note.id}
            onClick={() => choose(note)}
            className={`flex w-full cursor-pointer items-start gap-3 rounded-md border-0 px-3 py-2 text-left text-chatbox-primary ${active ? 'bg-chatbox-background-secondary' : 'bg-transparent hover:bg-chatbox-background-secondary'}`}
          >
            <ScalableIcon icon={IconFileText} size={18} className="mt-[2px] flex-shrink-0 text-chatbox-tertiary" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{note.name}</span>
              {note.folder && !hit && (
                <span className="block truncate text-xs text-chatbox-tertiary">{note.folder}</span>
              )}
              {hit && (
                <span className="block truncate text-xs text-chatbox-tertiary">
                  {hit.matchedBy === 'meaning'
                    ? `${t('by meaning')} ${Math.round((hit.relevance ?? 0) * 100)}%`
                    : t('by words')}
                  {hit.section ? ` · ${hit.section}` : ''}
                </span>
              )}
            </span>
          </button>
        )
      })}
      {searchMode === 'words' && (
        <Text c="chatbox-tertiary" size="xs" ta="center" py="sm" px="md">
          {t(
            'The embedding model is not installed, so only the words were compared. Install it in Settings → Knowledge Base.'
          )}
        </Text>
      )}
      {data.total > data.notes.length && (
        <Text c="chatbox-tertiary" size="xs" ta="center" py="sm" px="md">
          {t('Showing the newest {{shown}} of {{total}} notes. Search or choose a tag to narrow the list.', {
            shown: data.notes.length,
            total: data.total,
          })}
        </Text>
      )}
      {data.truncated && (
        <Text c="chatbox-tertiary" size="xs" ta="center" py="sm" px="md">
          {t('The folder is large: only the first files were looked at.')}
        </Text>
      )}
    </>
  )

  return (
    <Page title={title} right={controls}>
      <div className="flex h-full min-h-0">
        {showList && (
          <div
            ref={listBox}
            onPointerDownCapture={() => {
              area.current = 'list'
            }}
            className={`flex min-h-0 flex-col border-0 border-r border-solid border-chatbox-border-primary ${isSmallScreen ? 'w-full' : 'w-[340px] flex-shrink-0'}`}
          >
            {/* a search that takes time (the first one reads every note) shows it above the list */}
            {busy && loaded && (
              <Flex align="center" gap="xs" px="md" py={6} className="flex-shrink-0" data-testid="folder-notes-busy">
                <Loader size={12} />
                <Text size="xs" c="chatbox-tertiary">
                  {byMeaning && debounced.trim()
                    ? t('Searching by meaning… the first search reads all the notes.')
                    : t('Updating the list…')}
                </Text>
              </Flex>
            )}
            <ScrollArea className="min-h-0 flex-1" type="auto">
              <div className="p-2">{list}</div>
            </ScrollArea>
          </div>
        )}
        {showPane && (
          <div
            className="min-w-0 flex-1"
            onPointerDownCapture={() => {
              area.current = 'pane'
            }}
          >
            {selected ? (
              <FolderNotePane
                key={selected.id}
                note={selected}
                text={openText}
                ai={ai.modelName ? ai : undefined}
                related={related}
                onOpenNote={(id) => void follow(id, [...trail, selected.id])}
                onBack={trail.length ? () => void follow(trail[trail.length - 1], trail.slice(0, -1)) : undefined}
                onLink={async (other) => {
                  try {
                    const res = await notesFolder.link(selected.id, other.id)
                    if (!res.ok) toastActions.add(t('This note was changed outside Rebox; try again.'), 4000)
                    await refresh()
                  } catch (e) {
                    report(e)
                  }
                }}
                viewportRef={paneViewport}
                onRead={startReading}
                onClose={() => choose(null)}
                onOpen={() => void notesFolder.open(selected.id).catch(report)}
                onReveal={() => void notesFolder.reveal(selected.id).catch(report)}
                onCopy={() => {
                  if (openText === null) return
                  copyToClipboard(openText)
                  toastActions.add(t('copied to clipboard'), 2000)
                }}
                onStartChat={() => {
                  if (openText === null) return
                  setQuote(fragmentKind(openText) === 'prompt' ? promptText(openText) : formatSelectionQuote(openText))
                  void navigate({ to: '/' })
                }}
                onEdit={() => void openEditor(selected)}
                onDelete={() => {
                  void notesFolder
                    .remove(selected.id)
                    .then(() => {
                      setSelected(null)
                      return refresh()
                    })
                    .catch(report)
                }}
                onRename={(name) => {
                  void notesFolder
                    .rename(selected.id, name)
                    .then(async (id) => {
                      await refresh()
                      const entry = await notesFolder.list('', []).then((l) => l.notes.find((n) => n.id === id) ?? null)
                      setSelected(entry)
                    })
                    .catch(report)
                }}
                onToggleTask={(line) => {
                  void (async () => {
                    try {
                      const { text: body, mtimeMs } = await notesFolder.read(selected.id)
                      // the file may have changed since it was drawn: then the box is not where it was clicked
                      const next = body === openText ? toggleTaskLine(body, line) : null
                      const res = next === null ? { ok: false } : await notesFolder.write(selected.id, next, mtimeMs)
                      if (!res.ok) toastActions.add(t('This note was changed outside Rebox; try again.'), 4000)
                      void refresh()
                    } catch (e) {
                      report(e)
                    }
                  })()
                }}
                onAddTags={(tags) => {
                  void (async () => {
                    try {
                      const { text: body, mtimeMs } = await notesFolder.read(selected.id)
                      const res = await notesFolder.write(
                        selected.id,
                        editAboveAnnotations(body, (b) => appendTags(b, tags)),
                        mtimeMs
                      )
                      if (!res.ok) toastActions.add(t('This note was changed outside Rebox; try again.'), 4000)
                      void refresh()
                    } catch (e) {
                      report(e)
                    }
                  })()
                }}
              />
            ) : (
              <Flex h="100%" align="center" justify="center">
                <Text size="sm" c="chatbox-tertiary">
                  {t('Choose a note in the list.')}
                </Text>
              </Flex>
            )}
          </div>
        )}
      </div>
      {reading && selected && (
        <DocumentReader
          id={selected.id}
          name={selected.name}
          text={openText}
          startAt={reading.startAt}
          hasPrev={openIndex > 0}
          hasNext={openIndex >= 0 && openIndex < data.notes.length - 1}
          onPrev={() => stepTo(-1)}
          onNext={() => stepTo(1)}
          onClose={stopReading}
          marksKey={folder ? documentMarksKey(folder, selected.id) : undefined}
        />
      )}
    </Page>
  )
}
