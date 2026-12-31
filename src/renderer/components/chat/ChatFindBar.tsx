import { ActionIcon, Flex, Text } from '@mantine/core'
import { findInTexts, withoutAddresses } from '@shared/search'
import type { Session } from '@shared/types'
import { IconChevronDown, IconChevronUp, IconSearch, IconX } from '@tabler/icons-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { paint, rangesOf } from '@/components/notes/reader-tools'
import { focusMessageInput } from '@/hooks/dom'
import { cn } from '@/lib/utils'
import { visibleText } from '@/packages/search'
import * as scrollActions from '@/stores/scrollActions'
import { getAllMessageList } from '@/stores/sessionHelpers'
import { uiStore, useUIStore } from '@/stores/uiStore'

/** The search in the chat on the screen, as a browser has it: Ctrl/Cmd+F, how many there are, and steps between them */
export function ChatFindBar({ session }: { session: Session }) {
  const find = useUIStore((s) => s.chatFind)
  if (find?.sessionId !== session.id) return null
  // a result of the search window begins anew; Ctrl+F on an open bar only takes the cursor there
  return <Bar key={find.at ? find.nonce : 'open'} session={session} find={find} />
}

const list = () => uiStore.getState().messageListElement?.current ?? null
const drawnMessage = (id: string) =>
  list()?.querySelector<HTMLElement>(`.msg-content[data-message-id="${CSS.escape(id)}"]`) ?? null
const drawnMessages = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>('.msg-content[data-message-id]'))
/** The matches in a message as it is drawn: in its text, not in the cards of tools or the reasoning */
const drawnRanges = (message: HTMLElement, pattern: RegExp) =>
  Array.from(message.querySelectorAll('[data-message-text]')).flatMap((el) => rangesOf(el, pattern))

function Bar({ session, find }: { session: Session; find: { query: string; at?: string; nonce: number } }) {
  const { t } = useTranslation()
  const widthFull = useUIStore((s) => s.widthFull)
  const close = useUIStore((s) => s.closeChatFind)
  const field = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState(find.query)
  /** the message to begin with, until something else is typed */
  const [at, setAt] = useState(find.at)

  const messages = useMemo(() => getAllMessageList(session), [session])
  const texts = useMemo(
    () => messages.map((m) => (m.role === 'system' || m.isSummary ? '' : withoutAddresses(visibleText(m)))),
    [messages]
  )
  const found = useMemo(
    () => findInTexts(texts, query, at ? messages.findIndex((m) => m.id === at) : -1),
    [texts, query, at, messages]
  )
  const places = useMemo(
    () =>
      (found?.counts ?? []).flatMap((n, i) => Array.from({ length: n }, (_, k) => ({ message: messages[i].id, i, k }))),
    [found, messages]
  )
  const [position, setPosition] = useState(0)
  const current = Math.min(position, Math.max(0, places.length - 1))

  // what the painter reads: it runs whenever the list draws other messages, not only with this component
  const now = useRef({ found, places, current, messages })
  now.current = { found, places, current, messages }

  const repaint = useCallback(() => {
    const { found, places, current, messages } = now.current
    const root = list()
    if (!root || !found) return paint([], undefined)
    const counts = new Map(messages.map((m, i) => [m.id, found.counts[i]]))
    const place = places[current]
    const all: Range[] = []
    let one: Range | undefined
    for (const el of drawnMessages(root)) {
      const id = el.dataset.messageId ?? ''
      if (!counts.get(id)) continue
      const ranges = drawnRanges(el, found.pattern)
      all.push(...ranges)
      // a word in a folded part is counted but not drawn: the last one that is drawn stands for it
      if (id === place?.message) one = ranges[Math.min(place.k, ranges.length - 1)]
    }
    paint(all, one)
  }, [])

  // the list draws only the messages near the view: what comes in is marked too
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const soon = () => {
      timer ??= setTimeout(() => {
        timer = undefined
        repaint()
      }, 100)
    }
    const root = list()
    const observer = new MutationObserver(soon)
    if (root) observer.observe(root, { childList: true, subtree: true, characterData: true })
    soon()
    return () => {
      observer.disconnect()
      clearTimeout(timer)
      paint([], undefined)
    }
  }, [repaint])
  // biome-ignore lint/correctness/useExhaustiveDependencies: what is marked changed
  useEffect(repaint, [found, current])

  /** Brings a match into view; the last call wins */
  const call = useRef(0)
  const show = useCallback(
    async (n: number) => {
      const mine = ++call.current
      const place = now.current.places[n]
      setPosition(n)
      if (!place) return
      const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
      let settled = 0
      for (let i = 0; i < 15 && settled < 2; i++) {
        const el = drawnMessage(place.message)
        const { found } = now.current
        const ranges = el && found ? drawnRanges(el, found.pattern) : []
        const range = ranges[Math.min(place.k, ranges.length - 1)]
        const scroller = list()?.querySelector<HTMLElement>('[data-virtuoso-scroller="true"]')
        if (range && scroller) {
          const rect = range.getBoundingClientRect()
          const view = scroller.getBoundingClientRect()
          if (rect.top < view.top + 30 || rect.bottom > view.bottom - 30) {
            scroller.scrollTop += rect.top - view.top - view.height / 3
            settled = 0
          } else settled++
        } else {
          await scrollActions.scrollToMessage(session.id, place.message)
          // drawn, but the word is in a folded part: the message itself is what can be shown
          if (el) settled++
        }
        // the heights of the messages above become known as they are drawn, and the place moves
        await pause(range ? 60 : 120)
        if (call.current !== mine) return
      }
    },
    [session.id]
  )
  useEffect(
    () => () => {
      call.current = -1
    },
    []
  )

  // what is typed is shown from where the reader is, or from the message a result led to
  // biome-ignore lint/correctness/useExhaustiveDependencies: an answer that is being written must not move the view
  useEffect(() => {
    const { places, messages } = now.current
    if (places.length === 0) return
    const from = at ? messages.findIndex((m) => m.id === at) : firstInView(messages.map((m) => m.id))
    const first = places.findIndex((p) => p.i >= from)
    void show(first === -1 ? places.length - 1 : first)
  }, [query, at])

  // biome-ignore lint/correctness/useExhaustiveDependencies: each Ctrl+F takes the cursor here
  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [find.nonce])

  const step = (d: 1 | -1) => {
    if (places.length > 0) void show((current + d + places.length) % places.length)
  }
  const button = (label: string, icon: typeof IconX, onClick: () => void, enabled = true) => (
    <ActionIcon
      variant="subtle"
      color="chatbox-tertiary"
      size={28}
      aria-label={label}
      title={label}
      disabled={!enabled}
      onClick={onClick}
    >
      <ScalableIcon icon={icon} size={17} />
    </ActionIcon>
  )

  return (
    <search
      className="flex-none border-0 border-b border-solid border-chatbox-border-primary px-4 py-1.5"
      data-testid="chat-find"
    >
      <Flex align="center" gap="xs" className={cn(widthFull ? 'w-full' : 'max-w-narrow mx-auto')}>
        <IconSearch size={16} className="flex-none text-chatbox-tint-tertiary" />
        <input
          ref={field}
          value={query}
          placeholder={t('Find in this chat') ?? ''}
          aria-label={t('Find in this chat') ?? 'Find in this chat'}
          onChange={(e) => {
            setQuery(e.currentTarget.value)
            setAt(undefined)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') {
              e.preventDefault()
              step(e.shiftKey ? -1 : 1)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              close()
              focusMessageInput()
            }
          }}
          className="flex-1 min-w-0 h-7 border-0 outline-none bg-transparent text-chatbox-tint-primary placeholder:text-chatbox-tint-placeholder"
          style={{ font: 'inherit', fontSize: 14 }}
        />
        <Text size="xs" c="chatbox-tertiary" aria-live="polite" data-testid="chat-find-count">
          {places.length > 0
            ? t('{{n}} of {{total}}', { n: current + 1, total: places.length })
            : query.trim()
              ? t('Nothing found')
              : ''}
        </Text>
        {button(t('Previous match'), IconChevronUp, () => step(-1), places.length > 0)}
        {button(t('Next match'), IconChevronDown, () => step(1), places.length > 0)}
        {button(t('Close'), IconX, close)}
      </Flex>
    </search>
  )
}

/** The first of the messages that is on the screen, or 0 */
function firstInView(ids: string[]): number {
  const root = list()
  if (!root) return 0
  const top = root.getBoundingClientRect().top
  for (const el of drawnMessages(root)) {
    if (el.getBoundingClientRect().bottom > top) return Math.max(0, ids.indexOf(el.dataset.messageId ?? ''))
  }
  return 0
}
