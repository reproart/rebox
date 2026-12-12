import { ActionIcon, Button, Flex, Loader, Paper, Switch, Text, Tooltip } from '@mantine/core'
import type { ScheduledTask } from '@shared/tasks'
import {
  IconAlertTriangle,
  IconCheck,
  IconEdit,
  IconExternalLink,
  IconPlayerPlay,
  IconTrash,
} from '@tabler/icons-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { describeSchedule, formatDateTime } from './schedule-text'

/** A task: what it is and when it runs, how the last run went, and what can be done with it */
export function TaskCard(props: {
  task: ScheduledTask
  running: boolean
  /** another task is running: "Run now" waits */
  busy: boolean
  copilotName?: string
  /** the chat the task asks in (unset: a new chat each time) */
  chatName?: string
  /** the chat of the last run is still there */
  chatExists: boolean
  onOpenChat: () => void
  onRunNow: () => void
  onToggle: (enabled: boolean) => void
  onEdit: () => void
  onDelete: () => void
}) {
  const { task } = props
  const { t, i18n } = useTranslation()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const run = task.lastRun

  return (
    <Paper withBorder radius="md" p="sm" data-testid="task-card">
      <Flex justify="space-between" align="center" gap="xs">
        <Text fw={600} size="sm" truncate>
          {task.name}
        </Text>
        <Tooltip label={task.enabled ? t('Pause') : t('Resume')} withArrow openDelay={400}>
          <Switch
            size="xs"
            checked={task.enabled}
            aria-label={task.enabled ? (t('Pause') ?? 'Pause') : (t('Resume') ?? 'Resume')}
            onChange={(e) => props.onToggle(e.currentTarget.checked)}
          />
        </Tooltip>
      </Flex>
      <Text size="xs" c="chatbox-tertiary" mt={2}>
        {describeSchedule(task.schedule, t as never, i18n.language)}
        {props.chatName ? ` · ${props.chatName}` : ''}
        {props.copilotName ? ` · ${props.copilotName}` : ''}
        {task.telegram ? ' · Telegram' : ''}
      </Text>
      <Text size="sm" mt={6} lineClamp={3} className="whitespace-pre-wrap">
        {task.prompt}
      </Text>

      <Flex gap={6} mt={8} align="center" wrap="wrap">
        {props.running ? (
          <>
            <Loader size={12} />
            <Text size="xs">{t('Running now')}</Text>
          </>
        ) : !task.enabled ? (
          <Text size="xs" c="chatbox-tertiary">
            {t('Paused')}
          </Text>
        ) : task.nextRunAt !== null ? (
          <Text size="xs" c="chatbox-tertiary">
            {t('Next run: {{date}}', { date: formatDateTime(task.nextRunAt, i18n.language) })}
          </Text>
        ) : null}
        {run && !props.running && (
          <Flex gap={4} align="center">
            <ScalableIcon
              icon={run.status === 'done' ? IconCheck : IconAlertTriangle}
              size={13}
              className={
                run.status === 'done' ? 'text-[var(--chatbox-tint-success)]' : 'text-[var(--chatbox-tint-error)]'
              }
            />
            <Text size="xs" c="chatbox-tertiary" title={run.error}>
              {t('Last run: {{date}}', { date: formatDateTime(run.at, i18n.language) })}
              {run.late ? ` (${t('late')})` : ''}
              {run.status === 'error' && run.error ? ` — ${run.error}` : ''}
              {run.telegram === 'not-sent' ? ` · ${t('not sent to Telegram')}` : ''}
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
      </Flex>

      <Flex gap={2} mt="xs" align="center">
        {confirmDelete ? (
          <>
            <Text size="xs" c="red" mr={4}>
              {t('Delete this task?')}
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
            <Tooltip label={t('Run now')} withArrow openDelay={400}>
              <ActionIcon
                variant="subtle"
                color="chatbox-tertiary"
                size="md"
                aria-label={t('Run now') ?? 'Run now'}
                disabled={props.busy}
                onClick={props.onRunNow}
              >
                <ScalableIcon icon={IconPlayerPlay} size={16} />
              </ActionIcon>
            </Tooltip>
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
