import { Alert, Stack, Text, Title } from '@mantine/core'
import { IconLock, IconLockOpen } from '@tabler/icons-react'
import { type FC, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

interface SecretsStatus {
  encrypted: boolean
  platform: string
}

/** Where the API keys are kept: encrypted by the system's secret storage, or, with none, as they are */
export const KeyStorageSection: FC = () => {
  const { t } = useTranslation()
  const [status, setStatus] = useState<SecretsStatus | null>(null)

  useEffect(() => {
    const api = window.electronAPI
    if (!api?.invoke) return
    let alive = true
    void (api.invoke('secrets:status') as Promise<SecretsStatus>)
      .then((s) => alive && setStatus(s))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  if (!status) return null

  const store =
    status.platform === 'darwin'
      ? t('the macOS Keychain')
      : status.platform === 'win32'
        ? t('your Windows account (DPAPI)')
        : t('the system keyring')

  return (
    <Stack gap="xs">
      <Title order={5}>{t('API key storage')}</Title>
      {status.encrypted ? (
        <Alert color="green" variant="light" icon={<IconLock size={16} />}>
          <Text size="sm">
            {t(
              'Keys of providers and services (and tokens of MCP servers) are kept encrypted in the settings file, with {{store}}. The app itself uses them in the clear while it runs.',
              { store }
            )}
          </Text>
        </Alert>
      ) : (
        <Alert color="yellow" variant="light" icon={<IconLockOpen size={16} />}>
          <Text size="sm">
            {t(
              'Keys are kept in the settings file as they are: no system keyring was found (on Linux, install and unlock GNOME Keyring or KWallet and restart Rebox to have them encrypted). The file can be read by your user only.'
            )}
          </Text>
        </Alert>
      )}
    </Stack>
  )
}
