import { Flex, Text, UnstyledButton } from '@mantine/core'
import { claimBefore, type Source, shownSources, sourceLabels, sourcesFor, splitCitations } from '@shared/sources'
import type { Message } from '@shared/types'
import { getMessageText } from '@shared/utils/message'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useUIStore } from '@/stores/uiStore'

/** More than this are folded away: the line stays one line, or two */
const SHOWN = 5

/** The numbers in the text of an answer that open a source; undefined when it has none */
export function useAnswerSources(sessionId: string, message: Message) {
  const openSource = useUIStore((s) => s.openSource)
  // an answer being written changes many times a second, its sources only when a tool has answered
  const numbers =
    message.role === 'assistant'
      ? sourcesFor(message)
          .flatMap((s) => s.n ?? [])
          .join()
      : ''
  const onOpen = useCallback(
    (n: number, at: HTMLElement) => {
      const index = shownSources(message).list.findIndex((s) => s.n === n)
      if (index === -1) return
      openSource({ sessionId, messageId: message.id, at: index, claim: claimAt(at) })
    },
    [message, sessionId, openSource]
  )
  return useMemo(
    () => (numbers ? { known: new Set(numbers.split(',').map(Number)), onOpen } : undefined),
    [numbers, onOpen]
  )
}

/** The statement a number stands after, as it is on the screen */
function claimAt(el: HTMLElement): string {
  const block = el.closest('p, li, td, h1, h2, h3, h4, blockquote') ?? el.parentElement
  if (!block) return ''
  const range = document.createRange()
  range.setStart(block, 0)
  range.setEndBefore(el)
  return claimBefore(range.toString())
}

/** The same for a source opened from the line under the answer: the statement its number stands after first */
function claimOf(message: Message, source: Source): string {
  let words = ''
  for (const part of splitCitations(getMessageText(message, false, false), (n) => n === source.n)) {
    if (typeof part === 'number') return claimBefore(words)
    words = part
  }
  return ''
}

/** Under an answer: the sources it names; or, when it names none, what the model read for it */
export function AnswerSources({ sessionId, message }: { sessionId: string; message: Message }) {
  const { t } = useTranslation()
  const openSource = useUIStore((s) => s.openSource)
  const open = useUIStore((s) => (s.source?.messageId === message.id ? s.source.at : -1))
  const { cited, list } = useMemo(() => shownSources(message), [message])
  const [all, setAll] = useState(false)
  if (list.length === 0) return null

  // without numbers a document is named once, however many of its parts were read
  const rows = list
    .map((source, at) => ({ source, at }))
    .filter(({ source, at }) => cited || list.findIndex((s) => s.fileId === source.fileId) === at)
  const labels = sourceLabels(rows.map((r) => r.source))
  const shown = all ? rows : rows.slice(0, SHOWN)
  return (
    <Flex wrap="wrap" align="baseline" columnGap={14} rowGap={2} pt={6} data-testid="answer-sources">
      {!cited && (
        <Text size="xs" c="chatbox-tertiary">
          {t('The model read:')}
        </Text>
      )}
      {shown.map(({ source, at }, i) => (
        <UnstyledButton
          key={`${source.fileId}-${source.chunks.join('-')}`}
          title={[source.filename, source.section].filter(Boolean).join(' › ')}
          onClick={() => openSource({ sessionId, messageId: message.id, at, claim: claimOf(message, source) })}
          className="max-w-[260px] min-w-0"
        >
          <Text size="xs" truncate="end" c={open === at ? undefined : 'chatbox-tertiary'} className="hover:underline">
            {cited && (
              <Text span size="xs" c="chatbox-brand" mr={5}>
                {source.n}
              </Text>
            )}
            {labels[i]}
          </Text>
        </UnstyledButton>
      ))}
      {rows.length > shown.length && (
        <UnstyledButton onClick={() => setAll(true)}>
          <Text size="xs" c="chatbox-tertiary" className="hover:underline">
            {t('{{n}} more', { n: rows.length - shown.length })}
          </Text>
        </UnstyledButton>
      )}
    </Flex>
  )
}
