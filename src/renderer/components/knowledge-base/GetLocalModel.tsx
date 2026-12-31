import { Button, Flex, Text } from '@mantine/core'
import { LOCAL_EMBEDDING_DOWNLOAD_MB, type LocalEmbeddingsStatus } from '@shared/local-embeddings'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  cancelLocalEmbeddingsDownload,
  getLocalEmbeddingsStatus,
  startLocalEmbeddingsDownload,
} from '@/packages/local-embeddings'

/** One line where the offline model is missed: what it is for, and the button that gets it (see LocalEmbeddingsCard) */
export function GetLocalModel({ onInstalled }: { onInstalled: () => void }) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<LocalEmbeddingsStatus | null>(null)
  const working = status?.state === 'downloading' || status?.state === 'converting'
  const done = useRef(onInstalled)
  done.current = onInstalled

  // the download goes on in the main process when the window is closed; opened again, this shows how far it is
  useEffect(() => {
    let alive = true
    const read = async () => {
      const next = await getLocalEmbeddingsStatus().catch(() => null)
      if (!alive) return
      setStatus(next)
      if (next?.state === 'installed') done.current()
    }
    void read()
    const timer = working ? setInterval(read, 700) : undefined
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [working])

  if (!status || status.state === 'installed') return null
  const percent = status.total ? Math.round(((status.received ?? 0) / status.total) * 100) : 0
  return (
    <Flex align="center" gap="sm" wrap="wrap" data-testid="get-local-model">
      <Text size="xs" c={status.state === 'error' ? 'chatbox-error' : 'chatbox-tertiary'} className="flex-1 basis-60">
        {status.state === 'downloading'
          ? t('Downloading the model: {{percent}}%', { percent })
          : status.state === 'converting'
            ? t('Converting the model…')
            : status.state === 'error' && status.error
              ? status.error
              : t(
                  'It searches by words only now. To find what was said in other words, it needs a model that works on this computer.'
                )}
      </Text>
      {status.state === 'downloading' ? (
        <Button
          size="compact-sm"
          variant="subtle"
          color="chatbox-gray"
          onClick={() => cancelLocalEmbeddingsDownload().then(setStatus)}
        >
          {t('Cancel')}
        </Button>
      ) : (
        !working && (
          <Button size="compact-sm" variant="light" onClick={() => startLocalEmbeddingsDownload().then(setStatus)}>
            {t('Download ({{size}} MB)', { size: LOCAL_EMBEDDING_DOWNLOAD_MB })}
          </Button>
        )
      )}
    </Flex>
  )
}
