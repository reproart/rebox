import { Flex, Loader, Modal, Text } from '@mantine/core'
import {
  IconFileText,
  IconMessage,
  IconMessageCircle,
  IconNote,
  IconQuote,
  IconSearch,
  type TablerIcon,
} from '@tabler/icons-react'
import { useNavigate, useParams } from '@tanstack/react-router'
import clsx from 'clsx'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Chip } from '@/components/common/Chip'
import { Marked } from '@/components/common/Marked'
import { GetLocalModel } from '@/components/knowledge-base/GetLocalModel'
import { focusMessageInput } from '@/hooks/dom'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { type SearchScope, useSearch } from '@/hooks/useSearch'
import { useWhen } from '@/hooks/useWhen'
import { type FoundItem, RESULTS_SHOWN } from '@/packages/search'
import platform from '@/platform'
import * as scrollActions from '@/stores/scrollActions'
import { switchCurrentSession } from '@/stores/sessionActions'
import { useUIStore } from '@/stores/uiStore'

const ICONS: Record<FoundItem['kind'], TablerIcon> = {
  chat: IconMessage,
  message: IconMessageCircle,
  note: IconNote,
  prompt: IconQuote,
  file: IconFileText,
}
/** With this many results nobody misses the search by meaning */
const ENOUGH = 5

/**
 * The search window: results come while you type, words and meaning in one list, the best first. With nothing typed it
 * is a quick way to a recent chat or fragment.
 */
export default function SearchDialog() {
  const { t } = useTranslation()
  const isSmallScreen = useIsSmallScreen()
  const open = useUIStore((s) => s.openSearchDialog)
  const setOpen = useUIStore((s) => s.setOpenSearchDialog)
  const openChatFind = useUIStore((s) => s.openChatFind)
  const closeChatFind = useUIStore((s) => s.closeChatFind)
  const setNotesSource = useUIStore((s) => s.setNotesSource)
  const { sessionId: chatId } = useParams({ strict: false }) as { sessionId?: string }
  const navigate = useNavigate()
  const when = useWhen()

  // what was typed stays for the next time
  const [input, setInput] = useState('')
  const [wanted, setScope] = useState<SearchScope>('all')
  const [modelNonce, setModelNonce] = useState(0)
  const scope = wanted === 'chat' && !chatId ? 'all' : wanted
  const result = useSearch({ open, input, scope, chatId, modelNonce })
  const { rows } = result
  const current = result.input === input && result.scope === scope

  // the chosen row is kept by what it is: results that come later do not move the choice to another one
  const [chosen, setChosen] = useState<string | null>(null)
  const index = Math.max(
    0,
    rows.findIndex((r) => r.key === chosen)
  )
  const field = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const enterWaits = useRef(false)

  const change = (next: string) => {
    enterWaits.current = false
    setInput(next)
    setChosen(null)
  }
  const choose = (i: number) => {
    const next = Math.min(rows.length - 1, Math.max(0, i))
    if (!rows[next]) return
    setChosen(rows[next].key)
    list.current?.querySelector(`#search-result-${next}`)?.scrollIntoView({ block: 'nearest' })
  }
  const changeScope = (next: SearchScope) => {
    setScope(next)
    setChosen(null)
  }
  const scopes: { value: SearchScope; label: string }[] = [
    ...(chatId ? [{ value: 'chat' as const, label: t('This chat') }] : []),
    { value: 'all', label: t('Everywhere') },
    { value: 'fragments', label: t('Notes') },
  ]

  const close = () => {
    enterWaits.current = false
    setOpen(false)
  }

  const openRow = (row: FoundItem) => {
    close()
    if (row.kind === 'chat') switchCurrentSession(row.id)
    else if (row.kind === 'message' && row.messageId) {
      // the words are marked in the chat, and the bar there leads to the others
      if (result.words && !row.near) openChatFind(row.id, result.words, row.messageId)
      else {
        closeChatFind()
        void scrollActions.showMessage(row.id, row.messageId)
      }
      if (row.id !== chatId) switchCurrentSession(row.id)
    } else {
      setNotesSource(row.kind === 'file' ? 'folder' : 'rebox')
      void navigate({ to: '/notes', search: { open: row.id, at: Date.now() } })
    }
  }

  // Enter pressed before the results of the last letters came opens the first of them, not one of the list before
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when what was asked for is there
  useEffect(() => {
    if (!open || !enterWaits.current || !current) return
    if (rows[0]) openRow(rows[0])
    else if (!result.running) enterWaits.current = false
  }, [result])

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      choose(index + (e.key === 'ArrowDown' ? 1 : -1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (!current) enterWaits.current = true
      else if (rows[index]) openRow(rows[index])
    } else if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      // Shift+Tab goes to the buttons of the window as usual
      e.preventDefault()
      const at = scopes.findIndex((s) => s.value === scope)
      changeScope(scopes[(at + 1) % scopes.length].value)
    }
  }

  const words = result.words
  const nothing = current && !result.running && rows.length === 0 && input.trim() !== ''

  return (
    <Modal
      opened={open}
      onClose={() => {
        close()
        if (!isSmallScreen) setTimeout(focusMessageInput, 0)
      }}
      onEnterTransitionEnd={() => field.current?.select()}
      withCloseButton={false}
      returnFocus={false}
      fullScreen={isSmallScreen}
      size={680}
      yOffset="9vh"
      padding={0}
      radius="lg"
      zIndex={1300}
      transitionProps={{ duration: 0 }}
      title={undefined}
      aria-label={t('Search') ?? 'Search'}
      classNames={{
        content: 'border border-solid border-chatbox-border-primary flex flex-col overflow-hidden',
        body: 'flex flex-col min-h-0 flex-1',
      }}
      data-testid="search-window"
    >
      <Flex
        align="center"
        gap="sm"
        px="md"
        className="h-[54px] flex-none border-0 border-b border-solid border-chatbox-border-primary"
      >
        <IconSearch size={18} className="flex-none text-chatbox-tint-tertiary" />
        <input
          ref={field}
          data-autofocus
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls="search-results"
          aria-activedescendant={rows[index] ? `search-result-${index}` : undefined}
          aria-autocomplete="list"
          aria-label={t('Search') ?? 'Search'}
          placeholder={(platform.type === 'desktop' ? t('Search by words and by meaning') : t('Search...')) ?? ''}
          value={input}
          onChange={(e) => change(e.currentTarget.value)}
          onKeyDown={onKeyDown}
          className="flex-1 min-w-0 border-0 outline-none bg-transparent text-base text-chatbox-tint-primary placeholder:text-chatbox-tint-placeholder"
          style={{ font: 'inherit', fontSize: 16 }}
        />
        {/* it is seen only when the search takes a while */}
        {result.running && <Loader size={14} color="chatbox-tertiary" />}
        {!!result.total && (
          <Text size="xs" c="chatbox-tertiary" data-testid="search-total">
            {result.total}
          </Text>
        )}
      </Flex>
      <Flex
        gap={4}
        wrap="wrap"
        px="sm"
        pt="xs"
        className="flex-none"
        role="group"
        aria-label={t('Where to search') ?? ''}
      >
        {scopes.map((s) => (
          <Chip
            key={s.value}
            label={s.label}
            on={s.value === scope}
            onClick={() => {
              changeScope(s.value)
              field.current?.focus()
            }}
          />
        ))}
      </Flex>

      <div
        ref={list}
        className={clsx('overflow-y-auto px-2 py-1.5', isSmallScreen ? 'flex-1' : 'h-[min(460px,55vh)]')}
        data-testid="search-results"
      >
        {rows.length > 0 && !input.trim() && (
          <Text size="xs" fw={500} c="chatbox-tertiary" px={10} py={6}>
            {t('Recent')}
          </Text>
        )}
        <div role="listbox" id="search-results" aria-label={t('Search Results') ?? 'Search Results'}>
          {rows.map((row, i) => (
            <Row
              key={row.key}
              id={`search-result-${i}`}
              row={row}
              on={i === index}
              when={row.at > 0 ? when(row.at) : ''}
              onOpen={() => openRow(row)}
              onPoint={() => setChosen(row.key)}
            />
          ))}
        </div>
        {/* a chat says itself how many more it has; this is for a list that was cut */}
        {rows.length >= RESULTS_SHOWN && result.total > rows.length && !result.running && (
          <Text size="xs" c="chatbox-tertiary" px={10} py={6}>
            {t('The best {{shown}} of {{total}} are shown.', { shown: rows.length, total: result.total })}
          </Text>
        )}
        {rows.length === 0 && result.running && (
          <Text size="sm" c="chatbox-tertiary" ta="center" pt={60}>
            {t('Searching…')}
          </Text>
        )}
        {rows.length === 0 && !input.trim() && scope === 'chat' && (
          <Text size="sm" c="chatbox-tertiary" ta="center" pt={60}>
            {t('Type what to find in this chat.')}
          </Text>
        )}
        {nothing && (
          <div className="text-center pt-14 px-5">
            <Text fw={500}>{t('Nothing found')}</Text>
            <Text size="sm" c="chatbox-tertiary" mt={4}>
              {scope === 'chat'
                ? t('All the messages of this chat were looked through. Try fewer words.')
                : scope === 'fragments'
                  ? t('All the fragments were looked through. Try fewer words.')
                  : t('All the chats and fragments were looked through. Try fewer words.')}
            </Text>
          </div>
        )}
      </div>

      {result.noModel && words && rows.length < ENOUGH && (
        <div className="flex-none px-4 py-3 border-0 border-t border-solid border-chatbox-border-primary">
          <GetLocalModel onInstalled={() => setModelNonce((n) => n + 1)} />
        </div>
      )}
      {!isSmallScreen && (
        <Flex
          gap="md"
          px="md"
          py={8}
          wrap="wrap"
          className="flex-none border-0 border-t border-solid border-chatbox-border-primary"
        >
          {[t('↑↓ choose'), t('Enter open'), t('Tab where to search'), t('#tag inside a topic')].map((hint) => (
            <Text key={hint} size="xs" c="chatbox-tertiary">
              {hint}
            </Text>
          ))}
        </Flex>
      )}
    </Modal>
  )
}

function Row(props: {
  id: string
  row: FoundItem
  on: boolean
  when: string
  onOpen: () => void
  onPoint: () => void
}) {
  const { row, on } = props
  const { t } = useTranslation()
  const Icon = ICONS[row.kind]
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the field keeps the focus and has the keys (a combobox)
    // biome-ignore lint/a11y/useFocusableInteractive: the same
    <div
      id={props.id}
      role="option"
      aria-selected={on}
      data-key={row.key}
      data-kind={row.kind}
      onClick={props.onOpen}
      // moved, not entered: a list that scrolls under a still pointer does not change the choice
      onMouseMove={() => !on && props.onPoint()}
      className={clsx('flex gap-3 px-2.5 py-2 rounded-md cursor-pointer', on && 'bg-[var(--rebox-hover)]')}
    >
      <Icon size={16} className="flex-none mt-[3px] text-chatbox-tint-tertiary" />
      <div className="flex-1 min-w-0">
        <Flex align="baseline" gap="xs">
          <Text size="sm" fw={500} truncate="end" className="min-w-0">
            <Marked parts={row.titleParts} />
          </Text>
          {row.near && (
            <Text size="xs" c="chatbox-tertiary" className="flex-none">
              {t('by meaning')}
            </Text>
          )}
          {!!row.more && (
            <Text size="xs" c="chatbox-tertiary" className="flex-none">
              {t('{{n}} more in this chat', { n: row.more })}
            </Text>
          )}
          <Text size="xs" c="chatbox-tertiary" className="flex-none ml-auto">
            {props.when}
          </Text>
        </Flex>
        {row.line.length > 0 && (
          <Text size="sm" c="chatbox-secondary" truncate="end">
            <Marked parts={row.line} />
          </Text>
        )}
      </div>
    </div>
  )
}
