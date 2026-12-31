import { ActionIcon, Button, Flex, Paper, Switch, Text, Tooltip } from '@mantine/core'
import type { Reaction, ReactionRun } from '@shared/reactions'
import {
  IconAlertTriangle,
  IconCheck,
  IconEdit,
  IconExternalLink,
  IconEyeOff,
  IconHistory,
  IconPlayerSkipForward,
  IconRefresh,
  IconTrash,
} from '@tabler/icons-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { formatDateTime } from '@/components/tasks/schedule-text'

/** When a run of the journal was, to the second; for several in a row, from the first to the last */
function journalTime(run: ReactionRun, lang: string): string {
  const day = (at: number) => new Date(at).toLocaleDateString(lang, { day: 'numeric', month: 'short' })
  const time = (at: number) => new Date(at).toLocaleTimeString(lang)
  if (run.since === undefined) return `${day(run.at)}, ${time(run.at)}`
  return `${day(run.since)}, ${time(run.since)} – ${day(run.since) === day(run.at) ? '' : `${day(run.at)}, `}${time(run.at)}`
}

/** A reaction: what it listens to, its steps, where the result goes, how the last event went */
export function ReactionCard(props: {
  reaction: Reaction
  copilotName?: string
  chatName?: string
  chatExists: boolean
  onOpenChat: () => void
  onToggle: (enabled: boolean) => void
  onEdit: () => void
  onDelete: () => void
  onResetState: () => void
}) {
  const { reaction: r } = props
  const { t, i18n } = useTranslation()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [journal, setJournal] = useState(false)
  const steps = [r.pre ? t('script') : null, r.prompt ? t('model') : null, r.post ? t('script') : null].filter(Boolean)
  const targets = [
    r.delivery.telegram ? 'Telegram' : null,
    r.delivery.notify ? t('notification') : null,
    r.delivery.mqttTopic ? `MQTT ${r.delivery.mqttTopic}` : null,
  ].filter(Boolean)
  const run = r.lastRun
  const icon =
    run?.status === 'error'
      ? IconAlertTriangle
      : run?.status === 'skipped'
        ? IconPlayerSkipForward
        : run?.status === 'silent'
          ? IconEyeOff
          : IconCheck
  const statusText: Record<NonNullable<Reaction['lastRun']>['status'], string> = {
    delivered: t('sent'),
    silent: t('nothing to send'),
    skipped: t('skipped'),
    error: t('failed'),
  }

  return (
    <Paper withBorder radius="md" p="sm" data-testid="reaction-card">
      <Flex justify="space-between" align="center" gap="xs">
        <Text fw={600} size="sm" truncate>
          ⚡ {r.name}
        </Text>
        <Tooltip label={r.enabled ? t('Pause') : t('Resume')} withArrow openDelay={400}>
          <Switch
            size="xs"
            checked={r.enabled}
            aria-label={r.enabled ? (t('Pause') ?? 'Pause') : (t('Resume') ?? 'Resume')}
            onChange={(e) => props.onToggle(e.currentTarget.checked)}
          />
        </Tooltip>
      </Flex>
      <Text size="xs" c="chatbox-tertiary" mt={2} ff="monospace">
        {r.topic}
        {r.reads?.length ? ` · ${t('reads')} ${r.reads.join(', ')}` : ''}
      </Text>
      <Text size="xs" c="chatbox-tertiary" mt={2}>
        {steps.join(' → ') || t('script')} → {targets.join(', ') || t('only shown here')}
        {props.chatName ? ` · ${props.chatName}` : ''}
        {props.copilotName ? ` · ${props.copilotName}` : ''}
        {r.trusted ? ` · ${t('trusted')}` : ''}
        {r.cooldown ? ` · ${t('pause {{s}} s', { s: r.cooldown })}` : ''}
        {r.onlyChanges ? ` · ${t('only changes')}` : ''}
        {r.createdBy === 'model' ? ` · ${t('made by the model')}` : ''}
      </Text>
      {r.prompt && (
        <Text size="sm" mt={6} lineClamp={2} className="whitespace-pre-wrap">
          {r.prompt}
        </Text>
      )}
      {run && (
        <Flex gap={4} align="center" mt={6} wrap="wrap">
          <ScalableIcon
            icon={icon}
            size={13}
            className={
              run.status === 'error'
                ? 'text-[var(--chatbox-tint-error)]'
                : run.status === 'delivered'
                  ? 'text-[var(--chatbox-tint-success)]'
                  : 'text-[var(--chatbox-tint-tertiary)]'
            }
          />
          <Text size="xs" c="chatbox-tertiary" title={run.detail}>
            {formatDateTime(run.at, i18n.language)} · {run.topic ? `${run.topic} · ` : ''}
            {statusText[run.status]}
            {run.detail ? ` — ${run.detail}` : ''}
          </Text>
          {run.sessionId && props.chatExists && (
            <Button
              size="compact-xs"
              variant="subtle"
              leftSection={<ScalableIcon icon={IconExternalLink} size={12} />}
              onClick={props.onOpenChat}
            >
              {t('Open the chat')}
            </Button>
          )}
        </Flex>
      )}
      {journal && (
        <div className="mt-2 max-h-64 overflow-y-auto" data-testid="reaction-journal">
          {(r.runs ?? []).map((x) => (
            <Text
              key={`${x.at}-${x.since ?? ''}`}
              size="xs"
              c={x.status === 'error' ? 'chatbox-error' : 'chatbox-tertiary'}
              mb={2}
              className="break-words"
            >
              {journalTime(x, i18n.language)} · {statusText[x.status]}
              {x.count ? ` ×${x.count}` : ''}
              {x.topic ? ` · ${x.topic}` : ''}
              {x.payload ? ` = ${x.payload}` : ''}
              {x.detail ? ` — ${x.detail}` : ''}
            </Text>
          ))}
        </div>
      )}
      <Flex gap={2} mt="xs" align="center">
        {confirmDelete ? (
          <>
            <Text size="xs" c="red" mr={4}>
              {t('Delete this reaction?')}
            </Text>
            <Button size="compact-xs" color="red" variant="light" onClick={props.onDelete}>
              {t('Delete')}
            </Button>
            <Button size="compact-xs" variant="subtle" onClick={() => setConfirmDelete(false)}>
              {t('cancel')}
            </Button>
          </>
        ) : (
          <>
            <Tooltip label={t('Edit')} withArrow openDelay={400}>
              <ActionIcon
                variant="subtle"
                color="chatbox-tertiary"
                size="md"
                aria-label={t('Edit') ?? 'Edit'}
                onClick={props.onEdit}
              >
                <ScalableIcon icon={IconEdit} size={16} />
              </ActionIcon>
            </Tooltip>
            {!!r.runs?.length && (
              <Tooltip label={t('Last runs')} withArrow openDelay={400}>
                <ActionIcon
                  variant="subtle"
                  color="chatbox-tertiary"
                  size="md"
                  aria-label={t('Last runs') ?? 'Last runs'}
                  aria-expanded={journal}
                  onClick={() => setJournal(!journal)}
                >
                  <ScalableIcon icon={IconHistory} size={16} />
                </ActionIcon>
              </Tooltip>
            )}
            {(r.pre || r.post) && (
              <Tooltip label={t('Forget what the scripts remembered (state)')} withArrow openDelay={400}>
                <ActionIcon
                  variant="subtle"
                  color="chatbox-tertiary"
                  size="md"
                  aria-label={t('Forget what the scripts remembered (state)') ?? 'Reset state'}
                  onClick={props.onResetState}
                >
                  <ScalableIcon icon={IconRefresh} size={16} />
                </ActionIcon>
              </Tooltip>
            )}
            <Tooltip label={t('Delete')} withArrow openDelay={400}>
              <ActionIcon
                variant="subtle"
                color="red"
                size="md"
                aria-label={t('Delete') ?? 'Delete'}
                onClick={() => setConfirmDelete(true)}
              >
                <ScalableIcon icon={IconTrash} size={16} />
              </ActionIcon>
            </Tooltip>
          </>
        )}
      </Flex>
    </Paper>
  )
}
