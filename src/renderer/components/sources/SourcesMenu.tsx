import NiceModal from '@ebay/nice-modal-react'
import { Flex, Menu, Switch, Text, UnstyledButton } from '@mantine/core'
import { displayName } from '@shared/tags'
import type { KnowledgeBase, Session } from '@shared/types'
import type { SessionZimBook, ZimBook } from '@shared/zim'
import {
  IconBook,
  IconBooks,
  IconCheck,
  IconChevronRight,
  IconFolder,
  IconNotes,
  IconPlus,
  IconStack2,
  IconVocabulary,
  IconWorldWww,
  type TablerIcon,
} from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import clsx from 'clsx'
import { type FC, type ReactNode, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useKnowledgeBases, useKnowledgeBasesSupported } from '@/hooks/knowledge-base'
import { useMCPServerStatus } from '@/hooks/mcp'
import { useZimLibrary } from '@/hooks/zim'
import { navigateToSettings } from '@/modals/Settings'
import { books } from '@/packages/books'
import { knowledgeBaseFileTypes } from '@/packages/knowledge-base-files'
import {
  addSharedFolder,
  onlySharedFolder,
  removeSharedFolder,
  setFilesAllowWrite,
  setFoldersOn,
  shareFolder,
} from '@/packages/mcp/files'
import { chooseZimFiles } from '@/packages/zim'
import platform from '@/platform'
import { useSettingsStore } from '@/stores/settingsStore'
import * as toastActions from '@/stores/toastActions'
import { useUIStore } from '@/stores/uiStore'
import { FILES_SERVER_ID, folderLabel } from '../../../shared/mcp-files'
import { useChatBook } from './useChatBook'

const BASE_FILES = knowledgeBaseFileTypes('local', false).accept
const RECENT_SHOWN = 5
/** a second click of a double click must not land on what the first one opened */
const SETTLE_MS = 300

/** without what Electron puts in front of an error of the main process */
const cleanError = (text: string) => text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

interface Item {
  id: string
  name: string
  title?: string
  on: boolean
  pick: () => void
}

interface Source {
  id: string
  name: string
  icon: TablerIcon
  on: boolean
  title?: string
  /** a source that is only on or off */
  toggle?: () => void
  /** a source to choose from */
  items?: Item[]
  /** all of what was chosen on or off at once; the choice is kept */
  switchAll?: (on: boolean) => void
  none?: string
  detail?: string
  add?: { label: string; run: () => void }
  /** a way out when the source does not work */
  fix?: { label: string; run: () => void }
  hint?: string
}

/**
 * Rebox: everything the model may look in, behind one button under the input box: the web, knowledge bases, ZIM
 * libraries, a book, folders and notes. It is one entrance to separate things, which stay as they are. The two groups
 * say how far a choice reaches: this chat, or all of them. The button shows the icons of what is on.
 */
export const SourcesMenu: FC<{
  session: Session | null | undefined
  isNewSession: boolean
  isSmallScreen: boolean
  iconSize: number
  webBrowsing: boolean
  onWebBrowsingChange: (on: boolean) => void
  knowledgeBases: Pick<KnowledgeBase, 'id' | 'name'>[]
  onKnowledgeBasesChange: (list: Pick<KnowledgeBase, 'id' | 'name'>[]) => void
  zimBooks: SessionZimBook[]
  onToggleZimBook: (book: ZimBook) => void
  /** the tool servers the chat is limited to (by a copilot's profile) */
  chatServers?: string[]
}> = (props) => {
  const { t } = useTranslation()
  const { isSmallScreen, knowledgeBases, onKnowledgeBasesChange, zimBooks } = props
  const desktop = platform.type === 'desktop'
  const [opened, setOpened] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const expandedAt = useRef(0)
  const show = (open: boolean) => {
    setOpened(open)
    if (!open) setExpanded(null)
  }
  // a base is added after a dialog: by then the list in the props of that click is old
  const chosenBases = useRef(knowledgeBases)
  chosenBases.current = knowledgeBases

  // on the page, and not in the menu, which closes while the system asks for the files
  const baseFiles = useRef<HTMLInputElement>(null)

  const queryClient = useQueryClient()
  const { data: allBases } = useKnowledgeBases()
  const basesSupported = useKnowledgeBasesSupported()
  const { status: zim, files: zimFiles } = useZimLibrary()
  const recentBooks = useUIStore((s) => s.recentBooks)
  const { book, setBook } = useChatBook(props.session, props.isNewSession)
  const setSettings = useSettingsStore((s) => s.setSettings)
  const notes = useSettingsStore((s) => s.notesForModel === true)
  const mcp = useSettingsStore((s) => s.mcp)

  const filesOn = mcp.enabledBuiltinServers.includes(FILES_SERVER_ID)
  // the system asks before the model may change files; after a "no" the tools do not start, and nothing is shared
  const filesError = useMCPServerStatus(FILES_SERVER_ID)?.error
  const filesFailed = filesOn && !!filesError
  const filesHere = !props.chatServers || props.chatServers.includes(FILES_SERVER_ID)
  const shared = mcp.fileAccess?.folders ?? []
  const folders = [...shared, ...(mcp.recentFolders ?? []).filter((f) => !shared.includes(f)).slice(0, RECENT_SHOWN)]

  const failed = (err: unknown) => toastActions.add(cleanError(err instanceof Error ? err.message : String(err)), 5000)

  const makeBase = async (files: File[]) => {
    if (files.length === 0) return
    const made = await NiceModal.show<{ id: number; name: string } | undefined>('new-knowledge-base', { files })
    if (!made) return
    void queryClient.invalidateQueries({ queryKey: ['knowledge-bases'] })
    onKnowledgeBasesChange([...chosenBases.current, made])
  }

  const addZim = async () => {
    const chosen = await chooseZimFiles()
    if (chosen.length === 0) return
    setSettings((draft) => {
      draft.zimLibrary = { files: [...new Set([...zimFiles, ...chosen])] }
    })
    // the reader of these files is downloaded once, from the settings
    if (zim?.kiwix.state !== 'installed') navigateToSettings('/knowledge-base')
  }

  const chooseBook = async () => {
    try {
      const file = await books.choose()
      if (file.canceled) return
      const { info } = await books.open(file.path)
      if (info.drm) {
        toastActions.add(t('This book is protected (DRM) and cannot be read here.'), 5000)
        return
      }
      setBook({ path: file.path, title: info.title || folderLabel(file.path), author: info.author })
    } catch (err) {
      failed(err)
    }
  }

  const toggleFolder = (folder: string) => {
    if (filesOn && shared.includes(folder)) removeSharedFolder(folder)
    else if (filesOn) shareFolder(folder)
    // Files was off: one click lets the model into one folder, not into all that were shared once
    else onlySharedFolder(folder)
  }

  const bookList = [
    ...(book && !recentBooks.some((b) => b.path === book.path) ? [book] : []),
    ...recentBooks.filter((b, n) => n < RECENT_SHOWN || b.path === book?.path),
  ]

  const inChatAll: Source[] = [
    {
      id: 'web',
      name: t('Internet'),
      icon: IconWorldWww,
      on: props.webBrowsing,
      toggle: () => props.onWebBrowsingChange(!props.webBrowsing),
    },
    ...(desktop
      ? [
          {
            id: 'bases',
            name: t('Knowledge bases'),
            icon: IconVocabulary,
            on: knowledgeBases.length > 0,
            none: t('not chosen'),
            detail: knowledgeBases.map((kb) => displayName(kb.name)).join(', '),
            items: (allBases ?? []).map((kb) => {
              const on = knowledgeBases.some((x) => x.id === kb.id)
              return {
                id: String(kb.id),
                name: displayName(kb.name),
                on,
                pick: () =>
                  onKnowledgeBasesChange(
                    on
                      ? knowledgeBases.filter((x) => x.id !== kb.id)
                      : [...knowledgeBases, { id: kb.id, name: kb.name }]
                  ),
              }
            }),
            add: { label: t('New base from files…'), run: () => baseFiles.current?.click() },
          },
          {
            id: 'zim',
            name: t('Libraries (ZIM)'),
            icon: IconBooks,
            on: zimBooks.length > 0,
            none: t('not chosen'),
            detail: zimBooks.map((b) => b.title).join(', '),
            items: (zim?.books ?? []).map((b) => ({
              id: b.id,
              name: b.title || b.id,
              on: zimBooks.some((x) => x.id === b.id),
              pick: () => props.onToggleZimBook(b),
            })),
            add: { label: t('Add a ZIM file…'), run: () => void addZim().catch(failed) },
          },
          {
            id: 'book',
            name: t('Book'),
            icon: IconBook,
            on: !!book,
            none: t('none'),
            detail: book?.title,
            // one book at a time: another one takes its place
            items: bookList.map((b) => ({
              id: b.path,
              name: b.title,
              title: b.path,
              on: b.path === book?.path,
              pick: () =>
                setBook(b.path === book?.path ? undefined : { path: b.path, title: b.title, author: b.author }),
            })),
            add: { label: t('Choose a book…'), run: () => void chooseBook() },
          },
        ]
      : []),
  ]
  const inChat = inChatAll.filter((s) => s.id !== 'bases' || basesSupported)
  const everywhere: Source[] = [
    ...(desktop
      ? [
          {
            id: 'folders',
            name: t('Folders'),
            icon: IconFolder,
            on: filesOn && filesHere && !filesFailed && shared.length > 0,
            none: t('none'),
            // off: still there, in grey, to be switched on again
            detail: !filesOn
              ? shared.map(folderLabel).join(', ')
              : !filesHere
                ? t('off in this chat')
                : filesFailed
                  ? t('no access')
                  : shared.map(folderLabel).join(', '),
            items: folders.map((f) => ({
              id: f,
              name: folderLabel(f),
              title: f,
              on: filesOn && shared.includes(f),
              pick: () => toggleFolder(f),
            })),
            switchAll: shared.length > 0 ? setFoldersOn : undefined,
            add: { label: t('Add a folder…'), run: () => void addSharedFolder().catch(failed) },
            fix:
              filesFailed && mcp.fileAccess?.allowWrite !== false
                ? { label: t('Allow reading only'), run: () => setFilesAllowWrite(false) }
                : undefined,
            hint: !filesHere
              ? t("The copilot of this chat does not use folders. That is set in the copilot's profile.")
              : filesFailed
                ? /did not allow/.test(filesError)
                  ? t('You did not allow it in the window of the system, so the model does not see the folders.')
                  : cleanError(filesError)
                : mcp.fileAccess?.allowWrite === false
                  ? t('The model can only read the files.')
                  : t('The model reads the files by itself, and changes them only after you confirm it.'),
          },
        ]
      : []),
    {
      id: 'notes',
      name: t('My notes'),
      icon: IconNotes,
      on: notes,
      title: t('What the model reads in your notes is sent to its provider, like any message.') ?? undefined,
      toggle: () => setSettings({ notesForModel: !notes }),
    },
  ]
  const active = [...inChat, ...everywhere].filter((s) => s.on)
  const label = `${t('Sources')}: ${active.length > 0 ? active.map((s) => s.name).join(', ') : t('nothing is on')}`

  return (
    <>
      <input
        ref={baseFiles}
        type="file"
        multiple
        hidden
        accept={BASE_FILES}
        data-testid="new-base-files"
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? [])
          // the same file can be chosen again
          e.currentTarget.value = ''
          void makeBase(files)
        }}
      />
      <Menu
        trigger={isSmallScreen ? 'click' : 'hover'}
        openDelay={100}
        closeDelay={200}
        opened={opened}
        onChange={show}
        shadow="md"
        width={340}
        closeOnItemClick={false}
        position="top-start"
        transitionProps={{ transition: 'pop', duration: 200 }}
      >
        <Menu.Target>
          <UnstyledButton
            aria-label={label}
            data-testid="sources-button"
            className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--chatbox-background-tertiary)] transition-colors"
          >
            <IconStack2
              size={props.iconSize}
              strokeWidth={1.5}
              className={active.length > 0 ? 'text-[var(--chatbox-tint-brand)]' : 'text-[var(--rebox-icon)]'}
            />
            {!isSmallScreen &&
              active.map(({ id, icon: Icon }) => (
                <Icon
                  key={id}
                  size={14}
                  strokeWidth={1.6}
                  className="text-[var(--chatbox-tint-brand)]"
                  data-testid={`source-on-${id}`}
                />
              ))}
          </UnstyledButton>
        </Menu.Target>
        <Menu.Dropdown className="max-h-[70vh] overflow-y-auto" data-testid="sources-menu">
          {[
            { name: t('In this chat'), list: inChat },
            { name: t('In all chats'), list: everywhere },
          ].map((group) => (
            <div key={group.name}>
              <Menu.Label>{group.name}</Menu.Label>
              {group.list.map((source) => (
                <SourceRow
                  key={source.id}
                  source={source}
                  expanded={expanded === source.id}
                  onExpand={() => {
                    expandedAt.current = Date.now()
                    setExpanded((now) => (now === source.id ? null : source.id))
                  }}
                  settled={() => Date.now() - expandedAt.current > SETTLE_MS}
                  onLeave={() => show(false)}
                />
              ))}
            </div>
          ))}
        </Menu.Dropdown>
      </Menu>
    </>
  )
}

const Line: FC<{ children: ReactNode }> = ({ children }) => (
  <Flex align="center" gap="xs" className="min-w-0">
    {children}
  </Flex>
)

const SourceRow: FC<{
  source: Source
  expanded: boolean
  onExpand: () => void
  settled: () => boolean
  /** a dialog of the system opens: the menu must not stay behind it */
  onLeave: () => void
}> = ({ source, expanded, onExpand, settled, onLeave }) => {
  const { icon: Icon, items, add } = source
  const color = source.on ? 'text-[var(--chatbox-tint-brand)]' : 'text-[var(--rebox-icon)]'
  return (
    <>
      <Flex align="center">
        <Menu.Item
          className="flex-1 min-w-0"
          role={source.toggle ? 'menuitemcheckbox' : 'menuitem'}
          aria-checked={source.toggle ? source.on : undefined}
          aria-expanded={source.toggle ? undefined : expanded}
          title={source.title}
          data-testid={`source-${source.id}`}
          onClick={source.toggle ?? onExpand}
        >
          <Line>
            <Icon size={18} strokeWidth={1.5} className={clsx('flex-none', color)} />
            <Text size="sm" className="flex-none">
              {source.name}
            </Text>
            <Text
              size="xs"
              ta="right"
              truncate="end"
              c={source.on ? 'chatbox-brand' : 'chatbox-tertiary'}
              className="flex-1 min-w-0"
            >
              {source.toggle ? '' : source.detail || source.none}
            </Text>
            {source.toggle ? (
              <Switch
                size="xs"
                checked={source.on}
                readOnly
                tabIndex={-1}
                aria-hidden
                className="flex-none pointer-events-none"
              />
            ) : (
              <IconChevronRight
                size={14}
                className={clsx('flex-none text-[var(--rebox-icon)] transition-transform', expanded && 'rotate-90')}
              />
            )}
          </Line>
        </Menu.Item>
        {source.switchAll && (
          <Switch
            size="xs"
            ml={4}
            mr={12}
            checked={source.on}
            onChange={(e) => source.switchAll?.(e.currentTarget.checked)}
            aria-label={source.name}
            className="flex-none"
            data-testid={`source-switch-${source.id}`}
          />
        )}
      </Flex>
      {expanded && (
        <div className="ml-5 mb-1 pl-2 border-0 border-l border-solid border-chatbox-border-primary">
          {items?.map((item) => (
            <Menu.Item
              key={item.id}
              role="menuitemcheckbox"
              aria-checked={item.on}
              title={item.title}
              py={5}
              onClick={() => settled() && item.pick()}
            >
              <Line>
                <Text size="xs" truncate="end" c={item.on ? undefined : 'chatbox-secondary'} className="flex-1 min-w-0">
                  {item.name}
                </Text>
                {item.on && <IconCheck size={14} className="flex-none" color="var(--chatbox-tint-brand)" />}
              </Line>
            </Menu.Item>
          ))}
          {add && (
            <Menu.Item
              py={5}
              onClick={() => {
                if (!settled()) return
                onLeave()
                add.run()
              }}
            >
              <Line>
                <IconPlus size={14} className="flex-none" color="var(--chatbox-tint-brand)" />
                <Text size="xs" c="chatbox-brand">
                  {add.label}
                </Text>
              </Line>
            </Menu.Item>
          )}
          {source.fix && (
            <Menu.Item py={5} onClick={() => settled() && source.fix?.run()}>
              <Text size="xs" c="chatbox-brand">
                {source.fix.label}
              </Text>
            </Menu.Item>
          )}
          {source.hint && (
            <Text size="xs" c="chatbox-tertiary" px="sm" pb={6}>
              {source.hint}
            </Text>
          )}
        </div>
      )}
    </>
  )
}
