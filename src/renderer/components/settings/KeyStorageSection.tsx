import { Alert, Text } from '@mantine/core'
import { IconLockOpen } from '@tabler/icons-react'
import { type FC, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { OtherRow, Part } from '@/components/settings/rows'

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
    <Part name={t('API keys')}>
      {status.encrypted ? (
        <OtherRow
          name={t('API key storage')}
          more={t(
            'Keys of providers and services (and tokens of MCP servers) are kept encrypted in the settings file, with {{store}}. The app itself uses them in the clear while it runs.',
            { store }
          )}
        >
          <Text size="sm" c="chatbox-tertiary">
            {t('encrypted, with {{store}}', { store })}
          </Text>
        </OtherRow>
      ) : (
        <Alert color="yellow" variant="light" title={t('API key storage')} icon={<IconLockOpen size={16} />}>
          <Text size="sm">
            {t(
              'Keys are kept in the settings file as they are: no system keyring was found (on Linux, install and unlock GNOME Keyring or KWallet and restart Rebox to have them encrypted). The file can be read by your user only.'
            )}
          </Text>
        </Alert>
      )}
    </Part>
  )
}
