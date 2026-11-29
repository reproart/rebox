import { Button, Flex, Group, Loader, Paper, Progress, Stack, Text } from '@mantine/core'
import { LOCAL_EMBEDDING_DOWNLOAD_MB, type LocalEmbeddingsStatus } from '@shared/local-embeddings'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  cancelLocalEmbeddingsDownload,
  chooseLocalEmbeddingsFolder,
  getLocalEmbeddingsStatus,
  isLocalEmbeddingsSupported,
  startLocalEmbeddingsDownload,
} from '@/packages/local-embeddings'
import { toastError } from '@/packages/toast'
import { useSettingsStore } from '@/stores/settingsStore'

const MB = 1024 * 1024

/**
 * Offline embedding model for knowledge bases and large chat attachments:
 * download it (Hugging Face, converted to float16) or point to an existing folder.
 */
export function LocalEmbeddingsCard({ onInstalledChange }: { onInstalledChange?: (installed: boolean) => void }) {
  const { t } = useTranslation()
  const setSettings = useSettingsStore((s) => s.setSettings)
  const [status, setStatus] = useState<LocalEmbeddingsStatus | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const refresh = useCallback(async () => {
    const next = await getLocalEmbeddingsStatus().catch(() => null)
    setStatus(next)
    if (timer.current) clearTimeout(timer.current)
    if (next && (next.state === 'downloading' || next.state === 'converting')) {
      timer.current = setTimeout(refresh, 700)
    }
  }, [])

  useEffect(() => {
    void refresh()
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [refresh])

  const installed = status?.state === 'installed'
  useEffect(() => {
    if (status) onInstalledChange?.(installed)
  }, [status, installed, onInstalledChange])

  if (!isLocalEmbeddingsSupported() || !status) return null

  const setModelDir = (dir: string | undefined) => {
    setSettings((draft) => {
      draft.localEmbeddings = { ...(draft.localEmbeddings ?? {}), modelDir: dir }
    })
    // settings reach the main process asynchronously
    setTimeout(refresh, 400)
  }

  const chooseFolder = async () => {
    const result = await chooseLocalEmbeddingsFolder()
    if (!result || result.canceled) return
    if (!result.ok) {
      toastError(t('This folder does not contain a usable model: {{error}}', { error: result.error }))
      return
    }
    setModelDir(result.dir)
  }

  const received = status.received ?? 0
  const total = status.total ?? 0

  return (
    <Paper withBorder radius="md" p="md">
      <Stack gap="xs">
        <Flex justify="space-between" align="center" gap="md" wrap="wrap">
          <div>
            <Text fw={600} size="sm">
              {t('Local embeddings (offline)')}
            </Text>
            <Text size="xs" c="chatbox-tertiary">
              {t(
                'Multilingual model2vec model for knowledge bases and large chat attachments. Runs on this computer, no API key or internet needed.'
              )}
            </Text>
          </div>
          {installed && (
            <Text size="xs" c="chatbox-success" fw={600}>
              {t('Installed')}
            </Text>
          )}
        </Flex>

        {status.state === 'downloading' && (
          <Stack gap={4}>
            <Progress value={total ? (received / total) * 100 : 0} size="sm" />
            <Group justify="space-between">
              <Text size="xs" c="chatbox-tertiary">
                {total
                  ? `${(received / MB).toFixed(0)} / ${(total / MB).toFixed(0)} MB`
                  : `${(received / MB).toFixed(0)} MB`}
              </Text>
              <Button
                size="compact-xs"
                variant="subtle"
                color="chatbox-gray"
                onClick={() => cancelLocalEmbeddingsDownload().then(refresh)}
              >
                {t('Cancel')}
              </Button>
            </Group>
          </Stack>
        )}

        {status.state === 'converting' && (
          <Group gap="xs">
            <Loader size="xs" />
            <Text size="xs">{t('Converting the model…')}</Text>
          </Group>
        )}

        {status.state === 'error' && status.error && (
          <Text size="xs" c="chatbox-error">
            {status.error}
          </Text>
        )}

        {installed && (
          <Text size="xs" c="chatbox-tertiary" className="break-all">
            {status.dir}
          </Text>
        )}

        {status.state !== 'downloading' && status.state !== 'converting' && (
          <Group gap="xs">
            {!installed && (
              <Button size="xs" onClick={() => startLocalEmbeddingsDownload().then(refresh)}>
                {t('Download ({{size}} MB)', { size: LOCAL_EMBEDDING_DOWNLOAD_MB })}
              </Button>
            )}
            <Button size="xs" variant="light" onClick={chooseFolder}>
              {installed ? t('Change folder…') : t('Use existing folder…')}
            </Button>
            {status.customDir && (
              <Button size="xs" variant="subtle" color="chatbox-gray" onClick={() => setModelDir(undefined)}>
                {t('Use app folder')}
              </Button>
            )}
          </Group>
        )}
      </Stack>
    </Paper>
  )
}
