import NiceModal from '@ebay/nice-modal-react'
import { Anchor, Text } from '@mantine/core'
import { cacheShare } from '@shared/cache-stats'
import type { Message, RequestSummary } from '@shared/types'
import { type FC, type ReactNode, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { keptRequest, SNAPSHOTS_KEPT } from '@/packages/request-snapshots'
import { QUIET_CARD, QuietRow } from './QuietRow'

const Line: FC<{ name: string; children: ReactNode }> = ({ name, children }) => (
  <Text component="div" size="xs" c="chatbox-tertiary" lh="22px" className="break-words">
    <Text span inherit fw={500}>
      {name}:
    </Text>{' '}
    {children}
  </Text>
)

/**
 * What the request of an answer held (see shared/request-summary.ts), in the manner of the steps of an answer: one
 * quiet line that opens into a small card. It is not on the screen until it is asked for, from the menu of the answer
 * or among its opened steps. A line with nothing to say is left out.
 */
export const WhatModelSaw: FC<{
  message: Message
  /** opened from the menu: shown open, and closing it takes it off the screen */
  onClose?: () => void
}> = ({ message, onClose }) => {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(!!onClose)
  // opened from the menu of the last answer, the card would be behind the input box
  const card = useRef<HTMLDivElement>(null)
  const fromMenu = !!onClose
  useEffect(() => {
    if (!fromMenu) return
    // after the row has opened to its full height
    const timer = setTimeout(() => card.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 250)
    return () => clearTimeout(timer)
  }, [fromMenu])
  const seen = message.seen
  if (!seen) return null

  const about = (n: number) => `≈ ${n.toLocaleString(i18n.language)}`
  const total = seen.tokens.conversation + seen.tokens.standing + seen.tokens.once
  const how: Record<RequestSummary['files'][number]['how'], string> = {
    whole: t('whole'),
    beginning: t('its beginning, the rest on request'),
    search: t('by search'),
  }
  const cache = cacheShare(message)
  const full = open ? keptRequest(message.id) : undefined

  return (
    <QuietRow
      label={t('What the model saw')}
      detail={[
        t('Messages: {{count}}', { count: seen.messages }),
        seen.files.length > 0 ? t('Files: {{count}}', { count: seen.files.length }) : undefined,
        t('Tokens: {{count}}', { count: about(total) as unknown as number }),
      ]
        .filter(Boolean)
        .join(' · ')}
      expanded={open}
      onToggle={() => (onClose ? onClose() : setOpen((v) => !v))}
      bare
    >
      <div ref={card} className={QUIET_CARD} data-testid="what-model-saw">
        <Line name={t('Messages')}>
          {[
            String(seen.messages),
            seen.carried ? t('from the previous chapter: {{count}}', { count: seen.carried }) : undefined,
            seen.leftOut > 0 ? t('left out: {{count}}', { count: seen.leftOut }) : undefined,
            seen.summarized ? t('the earlier part as a summary') : undefined,
          ]
            .filter(Boolean)
            .join(', ')}
        </Line>
        {seen.files.length > 0 && (
          <Line name={t('Attachments')}>{seen.files.map((f) => `${f.name} (${how[f.how]})`).join(', ')}</Line>
        )}
        {seen.recall.length > 0 && (
          <Line name={t('Found in memory')}>
            {seen.recall
              .map((h) => {
                const what =
                  h.kind === 'this'
                    ? t('This chat')
                    : h.kind === 'note'
                      ? [t('Note'), h.title].filter(Boolean).join(' ')
                      : h.title
                return h.ref ? `${what}, ${h.ref}` : what
              })
              .join('; ')}
          </Line>
        )}
        {(seen.shortenedResults > 0 || seen.leftOutCalls > 0) && (
          <Line name={t('Earlier tool results')}>
            {[
              seen.shortenedResults > 0
                ? t('shortened to a note: {{count}}', { count: seen.shortenedResults })
                : undefined,
              seen.leftOutCalls > 0 ? t('left out: {{count}}', { count: seen.leftOutCalls }) : undefined,
            ]
              .filter(Boolean)
              .join(', ')}
          </Line>
        )}
        <Line name={t('Tools')}>{`${seen.tools}, ${seen.webSearch ? t('web search on') : t('web search off')}`}</Line>
        <Line name={t('Tokens')}>
          {(seen.tokens.tail !== undefined
            ? [
                // in the order of the request
                `${t('tools, at the start')} ${about(Math.max(0, seen.tokens.standing + seen.tokens.once - seen.tokens.tail))}`,
                `${t('conversation')} ${about(seen.tokens.conversation)}`,
                `${t('at the end, for one turn')} ${about(seen.tokens.tail)}`,
              ]
            : [
                `${t('conversation')} ${about(seen.tokens.conversation)}`,
                `${t('rules and tools')} ${about(seen.tokens.standing)}`,
                seen.tokens.once > 0 ? `${t('for this message only')} ${about(seen.tokens.once)}` : undefined,
              ]
          )
            .filter(Boolean)
            .join(' · ')}
        </Line>
        {cache ? (
          <Line name={t('From the cache of the provider')}>
            {t('{{cached}} of {{total}} tokens', {
              cached: cache.cached.toLocaleString(i18n.language),
              total: cache.input.toLocaleString(i18n.language),
            })}
          </Line>
        ) : null}
        <Text component="div" size="xs" c="chatbox-tertiary" lh="22px" mt={4}>
          {full ? (
            <Anchor
              component="button"
              type="button"
              inherit
              onClick={() => void NiceModal.show('request-viewer', { parts: full })}
            >
              {t('Show the whole request')}
            </Anchor>
          ) : (
            t('The whole request is kept for the last {{count}} answers, until the app is closed.', {
              count: SNAPSHOTS_KEPT,
            })
          )}
        </Text>
      </div>
    </QuietRow>
  )
}
