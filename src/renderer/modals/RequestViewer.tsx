import NiceModal, { useModal } from '@ebay/nice-modal-react'
import { Badge, Button, Collapse, Flex, Stack, Text, UnstyledButton } from '@mantine/core'
import type { RequestPart, RequestPlace } from '@shared/request-parts'
import { IconCheck, IconChevronDown, IconCopy } from '@tabler/icons-react'
import clsx from 'clsx'
import { type FC, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AdaptiveModal } from '@/components/common/AdaptiveModal'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { useCopied } from '@/hooks/useCopied'

const PLACES: RequestPlace[] = ['start', 'history', 'message', 'tail']

const PartBlock: FC<{ name: string; part: RequestPart; opened: boolean; tail: boolean }> = ({
  name,
  part,
  opened,
  tail,
}) => {
  const { i18n } = useTranslation()
  const [open, setOpen] = useState(opened)
  return (
    <div
      className={clsx(
        'rounded-xs border border-solid bg-chatbox-background-secondary',
        tail ? 'border-chatbox-tint-brand' : 'border-chatbox-border-secondary'
      )}
    >
      <UnstyledButton w="100%" px="sm" py={6} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Flex align="center" gap="xs">
          <Text size="sm" flex={1} truncate>
            {name}
          </Text>
          <Text size="xs" c="chatbox-tertiary" className="whitespace-nowrap">
            {`≈ ${part.tokens.toLocaleString(i18n.language)}`}
          </Text>
          <ScalableIcon
            icon={IconChevronDown}
            size={14}
            className={clsx('text-chatbox-tint-tertiary transition-transform', open && 'rotate-180')}
          />
        </Flex>
      </UnstyledButton>
      <Collapse in={open}>
        {open && (
          <Text
            size="sm"
            px="sm"
            pb="sm"
            className="max-h-[46vh] overflow-y-auto"
            style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'monospace' }}
          >
            {part.text}
          </Text>
        )}
      </Collapse>
    </div>
  )
}

/** The whole request of an answer by where its parts stand: what the provider can take from its cache, and what is new */
const RequestViewer = NiceModal.create(({ parts }: { parts: RequestPart[] }) => {
  const modal = useModal()
  const { t } = useTranslation()

  const places: Record<RequestPlace, { title: string; lives: string; about: string }> = {
    start: {
      title: t('At the start'),
      lives: t('the same every turn'),
      about: t(
        'The provider takes it from its cache as long as the tools and the prompt of the chat stay as they are.'
      ),
    },
    history: {
      title: t('History'),
      lives: t('only grows'),
      about: t(
        'The earlier messages as they are saved, also from the cache. Large results of tools become a note later.'
      ),
    },
    message: {
      title: t('New message'),
      lives: t('becomes history'),
      about: t('Your words and attachments.'),
    },
    tail: {
      title: t('At the end'),
      lives: t('lives one turn'),
      about: t(
        'All that may change from turn to turn: the date, the rules, the notes on the tools, what was found for the message. It is made anew each time and never saved in the chat, so the cache holds.'
      ),
    },
  }
  const nameOf = (p: RequestPart) =>
    p.place === 'tail'
      ? t('System instructions of the app')
      : p.kind === 'tools'
        ? t('Tools: {{count}}', { count: p.count })
        : p.kind === 'system'
          ? t('System prompt of the chat')
          : p.kind === 'steps'
            ? t('Steps of the answer so far')
            : p.place === 'history'
              ? t('Messages: {{count}}', { count: p.count })
              : t('Message')

  const all = PLACES.flatMap((place) => {
    const of = parts.filter((p) => p.place === place)
    return of.length > 0 ? [{ place, parts: of }] : []
  })
  const { copied, copy } = useCopied(
    all
      .map(({ place, parts: of }) =>
        [`##### ${places[place].title} (${places[place].lives})`, ...of.map((p) => `[${nameOf(p)}]\n${p.text}`)].join(
          '\n\n'
        )
      )
      .join('\n\n\n')
  )
  const onClose = () => {
    modal.resolve()
    void modal.hide()
  }

  return (
    <AdaptiveModal opened={modal.visible} onClose={onClose} size="lg" centered title={t('What the model saw')}>
      <Stack gap="md" className="max-h-[66vh] overflow-y-auto pr-1" data-testid="request-viewer">
        {all.map(({ place, parts: of }) => (
          <Stack key={place} gap={6} data-testid={`request-${place}`}>
            <Flex align="center" gap="xs">
              <Text fw={600} size="sm">
                {places[place].title}
              </Text>
              <Badge
                size="sm"
                variant="light"
                tt="none"
                fw={500}
                color={place === 'tail' ? 'chatbox-brand' : 'chatbox-gray'}
              >
                {places[place].lives}
              </Badge>
            </Flex>
            <Text size="xs" c="chatbox-tertiary">
              {places[place].about}
            </Text>
            {place === 'start' && !of.some((p) => p.kind === 'system') && (
              <Text size="xs" c="chatbox-tertiary">
                {t('The chat has no system prompt of its own.')}
              </Text>
            )}
            {of.map((p) => (
              <PartBlock
                key={p.kind}
                part={p}
                name={nameOf(p)}
                tail={place === 'tail'}
                opened={place === 'message' || place === 'tail'}
              />
            ))}
          </Stack>
        ))}
      </Stack>
      <AdaptiveModal.Actions>
        <AdaptiveModal.CloseButton onClick={onClose} />
        <Button
          onClick={copy}
          variant="light"
          leftSection={<ScalableIcon size={16} icon={copied ? IconCheck : IconCopy} />}
        >
          {copied ? t('copied to clipboard') : t('copy')}
        </Button>
      </AdaptiveModal.Actions>
    </AdaptiveModal>
  )
})

export default RequestViewer
