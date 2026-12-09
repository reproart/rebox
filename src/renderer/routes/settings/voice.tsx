import { Alert, Badge, Button, Group, Progress, Select, Stack, Text, Title } from '@mantine/core'
import { formatFileSize } from '@shared/utils'
import {
  VOICE_LANGUAGES,
  VOICE_MAX_SECONDS,
  type VoiceModelId,
  type VoiceStatus,
  voiceDownloadBytes,
} from '@shared/voice'
import { IconMicrophone } from '@tabler/icons-react'
import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { voiceApi, voiceAvailable } from '@/packages/voice/api'
import { useSettingsStore } from '@/stores/settingsStore'

export const Route = createFileRoute('/settings/voice')({
  component: RouteComponent,
})

const MODELS: { id: VoiceModelId; title: string; hint: string }[] = [
  {
    id: 'base',
    title: 'Whisper base',
    hint: 'Fast: a sentence in a second or two. Good for clear speech.',
  },
  {
    id: 'small',
    title: 'Whisper small',
    hint: 'More accurate, especially in Russian and other languages besides English, but about three times slower.',
  },
]

export function RouteComponent() {
  const { t } = useTranslation()
  const voice = useSettingsStore((s) => s.voice)
  const setSettings = useSettingsStore((s) => s.setSettings)
  const model = voice?.model ?? 'base'
  const language = voice?.language ?? ''
  const [status, setStatus] = useState<VoiceStatus | null>(null)

  const refresh = useCallback(async () => {
    if (voiceAvailable()) setStatus(await voiceApi.status(model))
  }, [model])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // while a download runs the status is read again and again
  useEffect(() => {
    if (status?.state !== 'downloading') return
    const timer = setInterval(() => void refresh(), 700)
    return () => clearInterval(timer)
  }, [status?.state, refresh])

  if (!voiceAvailable()) {
    return (
      <Stack p="md">
        <Text size="sm" c="chatbox-tertiary">
          {t('Voice input is available in the desktop app.')}
        </Text>
      </Stack>
    )
  }

  const pick = (id: VoiceModelId) => setSettings({ voice: { ...voice, model: id } })
  const download = async () => setStatus(await voiceApi.download(model))
  const cancel = async () => {
    await voiceApi.cancelDownload()
    setTimeout(() => void refresh(), 300)
  }
  const remove = async () => setStatus(await voiceApi.remove(model))

  const percent = status?.total ? Math.min(100, Math.round(((status.received ?? 0) / status.total) * 100)) : 0

  return (
    <Stack gap="lg" p="md">
      <Group gap="xs">
        <IconMicrophone size={22} />
        <Title order={5}>{t('Voice input')}</Title>
        {status?.state === 'installed' && (
          <Badge color="green" variant="light">
            {t('Ready')}
          </Badge>
        )}
      </Group>

      <Text size="sm" c="chatbox-tertiary">
        {t(
          'Press the microphone in the input box, speak, press it again: your words are written into the message where the cursor is. Esc drops a recording. Recognition runs on this computer with Whisper; the sound never leaves it.'
        )}
      </Text>

      <Stack gap="xs">
        <Text size="sm" fw={600}>
          {t('Speech model')}
        </Text>
        {MODELS.map((m) => (
          <Button
            key={m.id}
            variant={model === m.id ? 'light' : 'default'}
            color={model === m.id ? 'chatbox-brand' : undefined}
            justify="flex-start"
            h="auto"
            py={8}
            onClick={() => pick(m.id)}
          >
            <Stack gap={0} align="flex-start">
              <Text size="sm" fw={600}>
                {m.title} · {formatFileSize(voiceDownloadBytes(m.id))}
              </Text>
              <Text size="xs" c="chatbox-tertiary" style={{ whiteSpace: 'normal', textAlign: 'left' }}>
                {t(m.hint)}
              </Text>
            </Stack>
          </Button>
        ))}

        {status?.state === 'downloading' && (
          <Stack gap={4}>
            <Progress value={percent} size="sm" />
            <Group justify="space-between">
              <Text size="xs" c="chatbox-tertiary">
                {formatFileSize(status.received ?? 0)} / {formatFileSize(status.total ?? 0)}
              </Text>
              <Button size="compact-xs" variant="default" onClick={cancel}>
                {t('Cancel')}
              </Button>
            </Group>
          </Stack>
        )}
        {status?.state === 'not-installed' && (
          <Group>
            <Button onClick={download}>
              {t('Download {{size}}', { size: formatFileSize(voiceDownloadBytes(model)) })}
            </Button>
          </Group>
        )}
        {status?.state === 'error' && (
          <Alert color="red" variant="light">
            <Stack gap="xs">
              <Text size="sm">{status.error}</Text>
              <Group>
                <Button size="compact-sm" onClick={download}>
                  {t('Try again')}
                </Button>
              </Group>
            </Stack>
          </Alert>
        )}
        {status?.state === 'installed' && (
          <Group>
            <Button size="compact-sm" variant="default" color="red" onClick={remove}>
              {t('Delete the model')}
            </Button>
          </Group>
        )}
        <Text size="xs" c="chatbox-tertiary">
          {t(
            'The model is downloaded once from huggingface.co (the files are checked against their sha256) and kept in the app data folder; it is loaded when you first use the microphone and let go after ten minutes of rest.'
          )}
        </Text>
      </Stack>

      <Select
        label={t('Language')}
        description={t(
          'Detected automatically; name the language to stop Whisper from guessing wrong in a short phrase.'
        )}
        data={VOICE_LANGUAGES.map((l) => ({ value: l.code, label: l.code === '' ? t(l.label) : l.label }))}
        value={language}
        onChange={(value) => setSettings({ voice: { ...voice, language: value ?? '' } })}
        allowDeselect={false}
        w={300}
      />

      <Text size="xs" c="chatbox-tertiary">
        {t('A recording stops by itself after {{minutes}} minutes and is recognized as usual.', {
          minutes: VOICE_MAX_SECONDS / 60,
        })}
      </Text>
    </Stack>
  )
}
