import { Badge, Button, Collapse, Flex, Paper, PasswordInput, Stack, Text, Textarea, TextInput } from '@mantine/core'
import type { MqttSettings, MqttStatus } from '@shared/reactions'
import { IconChevronDown, IconChevronRight, IconDeviceFloppy } from '@tabler/icons-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import { reactionsApi } from '@/hooks/useReactions'

/** The MQTT broker the reactions listen on, and the topics Rebox may publish to */
export function MqttConnection(props: { status?: MqttStatus }) {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<MqttSettings>()
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [allowed, setAllowed] = useState('')
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void reactionsApi.mqtt().then((s) => {
      setSettings(s)
      setUrl(s.url)
      setUsername(s.username ?? '')
      setAllowed(s.publishAllowed.join('\n'))
      if (!s.url) setOpen(true)
    })
  }, [])

  const state = props.status?.state ?? 'off'
  const color = state === 'connected' ? 'green' : state === 'error' ? 'red' : state === 'connecting' ? 'yellow' : 'gray'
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
      publishAllowed: allowed
        .split(/[\n,]/)
        .map((x) => x.trim())
        .filter(Boolean),
      enabled,
    })
    setSaving(false)
    if (!result.ok) return setError(result.error)
    setSettings(result.settings)
    setPassword('')
  }

  return (
    <Paper withBorder radius="md" p="sm" data-testid="mqtt-connection">
      <Flex align="center" gap="xs" className="cursor-pointer" onClick={() => setOpen((o) => !o)}>
        <ScalableIcon icon={open ? IconChevronDown : IconChevronRight} size={14} />
        <Text fw={600} size="sm" flex={1}>
          {t('MQTT connection')}
        </Text>
        <Badge size="sm" variant="light" color={color}>
          {label}
        </Badge>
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
            {settings?.enabled && (
              <Button size="compact-sm" variant="subtle" onClick={() => void save(false)}>
                {t('Disconnect')}
              </Button>
            )}
          </Flex>
          <Text size="xs" c="chatbox-tertiary">
            {t(
              'Messages the broker kept from before (retained) are skipped when connecting. While Rebox is closed, messages are not kept for later.'
            )}
          </Text>
        </Stack>
      </Collapse>
    </Paper>
  )
}
