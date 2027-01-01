import {
  Button,
  Collapse,
  Flex,
  Paper,
  PasswordInput,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
} from '@mantine/core'
import type { MqttSettings, MqttStatus, PublishLogEntry } from '@shared/reactions'
import { IconChevronDown, IconChevronRight, IconDeviceFloppy } from '@tabler/icons-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { reactionsApi, useMqttPublishLog } from '@/hooks/useReactions'

/** The MQTT broker the reactions listen on, and the topics Rebox may publish to */
export function MqttConnection(props: { status?: MqttStatus }) {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<MqttSettings>()
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [allowed, setAllowed] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void reactionsApi.mqtt().then((s) => {
      setSettings(s)
      setUrl(s.url)
      setUsername(s.username ?? '')
      setAllowed(s.publishAllowed.join('\n'))
      setConfirm((s.publishConfirm ?? []).join('\n'))
      if (!s.url) setOpen(true)
    })
  }, [])

  const state = props.status?.state ?? 'off'
  const color = state === 'connected' ? 'green' : state === 'error' ? 'red' : 'chatbox-tertiary'
  const label =
    state === 'connected'
      ? t('Connected')
      : state === 'connecting'
        ? t('Connecting…')
        : state === 'error'
          ? t('Not connected')
          : t('Off')

  const save = async (enabled = true) => {
    setSaving(true)
    setError(undefined)
    const result = await reactionsApi.saveMqtt({
      url: url.trim(),
      username: username.trim() || undefined,
      ...(password ? { password } : {}),
      publishAllowed: lines(allowed),
      publishConfirm: lines(confirm),
      enabled,
    })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      // the words are beside the address
      return setOpen(true)
    }
    setSettings(result.settings)
    setPassword('')
  }

  /** On: as "Save and connect". Off: with what is saved, so that what is being typed is neither kept nor lost. */
  const toggle = async (on: boolean) => {
    if (on) {
      if (!url.trim()) return setOpen(true)
      return save(true)
    }
    if (!settings) return
    setSaving(true)
    const { url: saved, username: user, publishAllowed, publishConfirm = [] } = settings
    const result = await reactionsApi.saveMqtt({
      url: saved,
      username: user,
      publishAllowed,
      publishConfirm,
      enabled: false,
    })
    setSaving(false)
    if (result.ok) setSettings(result.settings)
  }

  return (
    <Paper withBorder radius="md" p="sm" data-testid="mqtt-connection">
      <Flex align="center" gap="sm">
        <UnstyledButton className="flex-1 min-w-0" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <Flex align="center" gap="xs">
            <ScalableIcon icon={open ? IconChevronDown : IconChevronRight} size={14} />
            <Text fw={600} size="sm">
              {t('MQTT connection')}
            </Text>
          </Flex>
        </UnstyledButton>
        <Switch
          size="sm"
          labelPosition="left"
          label={
            <Text span size="xs" c={color} data-testid="mqtt-state">
              {label}
            </Text>
          }
          aria-label={`${t('MQTT connection')}: ${label}`}
          checked={settings?.enabled === true}
          disabled={!settings || saving}
          onChange={(e) => void toggle(e.currentTarget.checked)}
          data-testid="mqtt-switch"
        />
      </Flex>
      {state === 'error' && props.status?.error && (
        <Text size="xs" c="red" mt={4}>
          {props.status.error}
        </Text>
      )}
      {state === 'connected' && (props.status?.subscribed.length ?? 0) > 0 && (
        <Text size="xs" c="chatbox-tertiary" mt={4}>
          {t('Listening to: {{topics}}', { topics: props.status?.subscribed.join(', ') })}
        </Text>
      )}
      <Collapse in={open}>
        <Stack gap="xs" mt="xs">
          <TextInput
            label={t('Broker address')}
            placeholder="mqtt://192.168.1.10:1883"
            description={t('mqtt:// for the home network, mqtts:// encrypted, ws:// or wss:// through WebSocket')}
            value={url}
            onChange={(e) => setUrl(e.currentTarget.value)}
          />
          <Flex gap="xs">
            <TextInput
              label={t('User')}
              value={username}
              onChange={(e) => setUsername(e.currentTarget.value)}
              flex={1}
            />
            <PasswordInput
              label={t('Password')}
              placeholder={settings?.hasPassword ? (t('saved; type to change') ?? '') : ''}
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
              flex={1}
            />
          </Flex>
          <Textarea
            label={t('Rebox may publish to')}
            description={t(
              'Topics, one a line (+ and # allowed). While the list is empty, Rebox publishes nowhere. Never to a topic that starts a reaction: it would loop.'
            )}
            placeholder={'home/fan/set\nhome/lights/#'}
            autosize
            minRows={2}
            value={allowed}
            onChange={(e) => setAllowed(e.currentTarget.value)}
          />
          <Textarea
            label={t('Only after you confirm')}
            description={t(
              'The model in a chat may publish here only after you say yes, each time. From Telegram, tasks and the API, never. Takes over the list above for these topics.'
            )}
            placeholder={'home/door/lock\nhome/heating/#'}
            autosize
            minRows={2}
            value={confirm}
            onChange={(e) => setConfirm(e.currentTarget.value)}
          />
          {error && (
            <Text size="xs" c="red">
              {error}
            </Text>
          )}
          <Flex gap={4}>
            <Button
              size="compact-sm"
              variant="light"
              loading={saving}
              leftSection={<ScalableIcon icon={IconDeviceFloppy} size={14} />}
              onClick={() => void save(true)}
            >
              {t('Save and connect')}
            </Button>
          </Flex>
          <Text size="xs" c="chatbox-tertiary">
            {t(
              'Messages the broker kept from before (retained) are skipped when connecting. While Rebox is closed, messages are not kept for later.'
            )}
          </Text>
        </Stack>
      </Collapse>
      <PublishLog />
    </Paper>
  )
}

const lines = (text: string) =>
  text
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean)

/** The latest publishes, newest first */
function PublishLog() {
  const { t } = useTranslation()
  const log = useMqttPublishLog()
  const [open, setOpen] = useState(false)
  if (log.length === 0) return null
  const sources: Record<PublishLogEntry['source'], string> = {
    chat: t('chat'),
    telegram: 'Telegram',
    task: t('task'),
    api: 'API',
    reaction: t('reaction'),
  }
  return (
    <Stack gap={2} mt="xs" data-testid="mqtt-publish-log">
      <Flex align="center" gap="xs" className="cursor-pointer" onClick={() => setOpen((o) => !o)}>
        <ScalableIcon icon={open ? IconChevronDown : IconChevronRight} size={12} />
        <Text size="xs" c="chatbox-tertiary">
          {t('Published lately: {{count}}', { count: log.length })}
        </Text>
      </Flex>
      <Collapse in={open}>
        <Stack gap={2}>
          {log.map((e, i) => (
            <Text key={`${e.at}-${i}`} size="xs" c={e.ok ? undefined : 'red'} className="break-all">
              {new Date(e.at).toLocaleTimeString()} · {sources[e.source]}
              {e.source === 'reaction' && e.from ? ` «${e.from}»` : ''} · {e.topic} ← {e.payload}
              {e.ok ? '' : ` — ${e.error}`}
            </Text>
          ))}
        </Stack>
      </Collapse>
    </Stack>
  )
}
