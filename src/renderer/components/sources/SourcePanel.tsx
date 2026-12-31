import { ActionIcon, Flex, ScrollArea, Text, UnstyledButton } from '@mantine/core'
import { type Source, shownSources } from '@shared/sources'
import { displayName } from '@shared/tags'
import type { Session } from '@shared/types'
import { IconChevronLeft, IconChevronRight, IconExternalLink, IconX, type TablerIcon } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import Markdown from '@/components/Markdown'
import { nearestSentence, paintAs } from '@/components/notes/reader-tools'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import platform from '@/platform'
import { getAllMessageList } from '@/stores/sessionHelpers'
import * as toastActions from '@/stores/toastActions'
import { useUIStore } from '@/stores/uiStore'

const controller = () => (platform.type === 'desktop' ? platform.getKnowledgeBaseController() : undefined)

/** Beside the chat: the place in a document that a statement of an answer rests on */
export function SourcePanel({ session }: { session: Session }) {
  const { t } = useTranslation()
  const isSmallScreen = useIsSmallScreen()
  const open = useUIStore((s) => s.source)
  const openSource = useUIStore((s) => s.openSource)
  const close = useUIStore((s) => s.closeSource)

  const list = useMemo(() => {
    const message =
      open?.sessionId === session.id ? getAllMessageList(session).find((m) => m.id === open.messageId) : undefined
    return message ? shownSources(message).list : []
  }, [session, open?.sessionId, open?.messageId])
  const source = open ? list[open.at] : undefined
  if (!open || !source) return null

  // the statement belongs to the source it was opened from
  const go = (d: 1 | -1) => openSource({ ...open, at: (open.at + d + list.length) % list.length, claim: '' })
  const button = (label: string | null, icon: TablerIcon, onClick: () => void) => (
    <ActionIcon
      variant="subtle"
      color="chatbox-tertiary"
      size="md"
      aria-label={label ?? ''}
      title={label ?? ''}
      onClick={onClick}
    >
      <ScalableIcon icon={icon} size={16} />
    </ActionIcon>
  )
  return (
    <aside
      aria-label={t('Source {{n}}', { n: source.n ?? open.at + 1 }) ?? ''}
      data-testid="source-panel"
      className={clsx(
        'flex flex-col border-0 border-l border-solid border-chatbox-border-primary bg-chatbox-background-primary',
        isSmallScreen ? 'absolute inset-0 z-20' : 'h-full w-[420px] max-w-[45%] min-w-[300px] flex-none'
      )}
    >
      <Flex align="center" gap={2} pl="md" pr="xs" h={40} className="flex-none">
        <Text size="xs" c="chatbox-tertiary" className="min-w-0 flex-1">
          {source.n === undefined ? t('Read by the model') : t('Source {{n}}', { n: source.n })}
        </Text>
        {list.length > 1 && (
          <>
            {button(t('Previous source'), IconChevronLeft, () => go(-1))}
            {button(t('Next source'), IconChevronRight, () => go(1))}
          </>
        )}
        {button(t('Close'), IconX, close)}
      </Flex>
      <Passage key={`${source.fileId}-${source.chunks.join()}-${open.at}`} source={source} claim={open.claim} />
    </aside>
  )
}

function Passage({ source, claim }: { source: Source; claim: string }) {
  const { t } = useTranslation()
  const { data: now, isPending } = useQuery({
    queryKey: ['source-passage', source.fileId, source.chunks],
    // the document may have been changed or taken out since it was looked at last
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => (await controller()?.readPassage?.(source.fileId, source.chunks)) ?? null,
    retry: false,
  })
  // a long section is read by the model up to a limit
  const same = !!now?.text && now.text.startsWith(source.text)
  const body = useRef<HTMLDivElement>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: marked once the text around it is there and it stands still
  useEffect(() => {
    if (isPending || !body.current) return
    const range = claim ? nearestSentence(body.current, claim) : undefined
    paintAs('source-match', range ? [range] : [])
    const at = range?.startContainer.parentElement
    if (at) at.scrollIntoView({ block: 'center' })
    else body.current.scrollIntoView({ block: 'nearest' })
    return () => paintAs('source-match', [])
  }, [isPending, claim, source])

  const openFile = async () => {
    const { error } = (await controller()?.openFile?.(source.fileId)) ?? {}
    if (error === 'not_found') {
      toastActions.add(t('The file is not where it was. It may have been moved or deleted.'), 4000)
    } else if (error) toastActions.add(t('Could not open the file: {{error}}', { error }), 5000)
  }

  return (
    <ScrollArea className="min-h-0 flex-1" type="auto">
      <div className="px-4 pb-6 text-sm">
        <Text fw={600} className="break-words">
          {source.filename}
        </Text>
        <Text size="xs" c="chatbox-tertiary" mb="sm" className="break-words">
          {[now ? displayName(now.base) : '', source.section].filter(Boolean).join(' › ')}
        </Text>
        {!isPending && !same && (
          <Text size="xs" c="chatbox-warning" mb="sm" data-testid="source-note">
            {now
              ? t('The document has changed since. Below is what the model read.')
              : t('This document is no longer in the base. Below is what the model read.')}
          </Text>
        )}
        {same && now?.before && (
          <div className="opacity-60">
            <Markdown>{now.before}</Markdown>
          </div>
        )}
        <div
          ref={body}
          data-testid="source-passage"
          className="my-2 rounded-md px-3 py-1 bg-chatbox-background-brand-secondary"
        >
          <Markdown>{source.text}</Markdown>
        </div>
        {same && now?.after && (
          <div className="opacity-60">
            <Markdown>{now.after}</Markdown>
          </div>
        )}
        {now?.canOpen && (
          <UnstyledButton onClick={() => void openFile()} mt="sm" className="flex items-center gap-1.5">
            <IconExternalLink size={16} className="text-chatbox-tint-brand" />
            <Text size="sm" c="chatbox-brand">
              {t('Open the file')}
            </Text>
          </UnstyledButton>
        )}
      </div>
    </ScrollArea>
  )
}
