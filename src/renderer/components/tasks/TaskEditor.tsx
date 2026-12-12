import { Button, Chip, Flex, NumberInput, Paper, Select, Stack, Switch, Text, Textarea, TextInput } from '@mantine/core'
import { cleanSchedule, INTERVAL_HOURS_MAX, type Schedule, type ScheduledTask, type TaskInput } from '@shared/tasks'
import { IconDeviceFloppy } from '@tabler/icons-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { useMyCopilots } from '@/hooks/useCopilots'
import { fromLocalInput, toLocalInput, WEEK_ORDER, weekdayName } from './schedule-text'

type Kind = Schedule['kind']

/** The card in which a task is made or changed: what to ask, how, and when */
export function TaskEditor(props: {
  task?: ScheduledTask
  /** Telegram is linked and connected: only then can an answer be sent there */
  telegramConnected: boolean
  onSave: (input: TaskInput) => void
  onCancel: () => void
}) {
  const { t, i18n } = useTranslation()
  const { copilots } = useMyCopilots()
  const initial = props.task
  const [name, setName] = useState(initial?.name ?? '')
  const [prompt, setPrompt] = useState(initial?.prompt ?? '')
  const [copilotId, setCopilotId] = useState<string | null>(initial?.copilotId ?? null)
  const [kind, setKind] = useState<Kind>(initial?.schedule.kind ?? 'daily')
  const [time, setTime] = useState(initial && 'time' in initial.schedule ? initial.schedule.time : '08:00')
  const [days, setDays] = useState<string[]>(
    initial?.schedule.kind === 'weekly' ? initial.schedule.days.map(String) : ['1']
  )
  const [hours, setHours] = useState<number | string>(
    initial?.schedule.kind === 'interval' ? initial.schedule.hours : 6
  )
  const [once, setOnce] = useState(
    initial?.schedule.kind === 'once' ? toLocalInput(initial.schedule.at) : toLocalInput(Date.now() + 3_600_000)
  )
  const [telegram, setTelegram] = useState(initial?.telegram ?? props.telegramConnected)

  // Telegram may become connected after the card opened (the status arrives late)
  useEffect(() => {
    if (!initial && props.telegramConnected) setTelegram(true)
  }, [initial, props.telegramConnected])

  const schedule = useMemo(
    () =>
      cleanSchedule(
        kind === 'daily' || kind === 'weekdays'
          ? { kind, time }
          : kind === 'weekly'
            ? { kind, days: days.map(Number), time }
            : kind === 'interval'
              ? { kind, hours: Number(hours) }
              : { kind, at: fromLocalInput(once) }
      ),
    [kind, time, days, hours, once]
  )
  const valid = name.trim() !== '' && prompt.trim() !== '' && schedule !== null

  const kinds: { value: Kind; label: string }[] = [
    { value: 'daily', label: t('Every day') },
    { value: 'weekdays', label: t('On weekdays') },
    { value: 'weekly', label: t('On chosen days') },
    { value: 'interval', label: t('Every few hours') },
    { value: 'once', label: t('Once') },
  ]

  return (
    <Paper withBorder radius="md" p="sm" data-testid="task-editor">
      <Stack gap="xs">
        <TextInput
          label={t('Name')}
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          placeholder={t('Morning news') ?? ''}
          data-autofocus
        />
        <Textarea
          label={t('What to ask')}
          autosize
          minRows={3}
          maxRows={10}
          value={prompt}
          onChange={(e) => setPrompt(e.currentTarget.value)}
          placeholder={t('Find the main news about … and summarize them in five lines') ?? ''}
        />
        <Select
          label={t('Copilot')}
          data={copilots.map((c) => ({ value: c.id, label: c.name }))}
          value={copilotId}
          onChange={setCopilotId}
          placeholder={t('No copilot') ?? ''}
          clearable
          searchable
        />
        <Flex gap="xs" wrap="wrap" align="flex-end">
          <Select
            label={t('When')}
            data={kinds}
            value={kind}
            onChange={(v) => v && setKind(v as Kind)}
            allowDeselect={false}
            w={200}
          />
          {(kind === 'daily' || kind === 'weekdays' || kind === 'weekly') && (
            <TextInput
              label={t('Time')}
              type="time"
              value={time}
              onChange={(e) => setTime(e.currentTarget.value)}
              w={120}
            />
          )}
          {kind === 'interval' && (
            <NumberInput
              label={t('Hours')}
              min={1}
              max={INTERVAL_HOURS_MAX}
              allowDecimal={false}
              value={hours}
              onChange={setHours}
              w={100}
            />
          )}
          {kind === 'once' && (
            <TextInput
              label={t('Date and time')}
              type="datetime-local"
              value={once}
              onChange={(e) => setOnce(e.currentTarget.value)}
            />
          )}
        </Flex>
        {kind === 'weekly' && (
          <Chip.Group multiple value={days} onChange={setDays}>
            <Flex gap={6} wrap="wrap">
              {WEEK_ORDER.map((d) => (
                <Chip key={d} value={String(d)} size="xs" variant="light">
                  {weekdayName(d, 'short', i18n.language)}
                </Chip>
              ))}
            </Flex>
          </Chip.Group>
        )}
        <Switch
          size="xs"
          label={t('Send the answer to Telegram')}
          checked={telegram && props.telegramConnected}
          disabled={!props.telegramConnected}
          onChange={(e) => setTelegram(e.currentTarget.checked)}
        />
        {!props.telegramConnected && (
          <Text size="xs" c="chatbox-tertiary">
            {t('Connect Telegram in Settings → Telegram to get the answers on your phone.')}
          </Text>
        )}
        <Text size="xs" c="chatbox-tertiary">
          {t(
            'The task runs while Rebox is open, in a new chat each time, without Shell and without changing files (nobody is there to confirm).'
          )}
        </Text>
        <Flex gap={2}>
          <Button
            size="compact-sm"
            variant="light"
            leftSection={<ScalableIcon icon={IconDeviceFloppy} size={14} />}
            disabled={!valid}
            onClick={() =>
              schedule &&
              props.onSave({
                name,
                prompt,
                copilotId: copilotId ?? undefined,
                schedule,
                telegram: telegram && props.telegramConnected,
              })
            }
          >
            {t('Save')}
          </Button>
          <Button size="compact-sm" variant="subtle" onClick={props.onCancel}>
            {t('cancel')}
          </Button>
        </Flex>
      </Stack>
    </Paper>
  )
}
