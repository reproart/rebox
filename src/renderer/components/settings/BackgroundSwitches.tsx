import type { BackgroundStatus, OnClose } from '@shared/background'
import { Stack, Switch } from '@mantine/core'
import { type FC, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSettingsStore } from '@/stores/settingsStore'

/**
 * What lets tasks, reactions, Telegram and the local API work while nobody looks: the window that is only hidden when it
 * is closed (see shared/background.ts), and starting with the computer. In the general settings and on the tasks page.
 */
export const BackgroundSwitches: FC<{ size?: 'xs' | 'sm' }> = ({ size = 'sm' }) => {
  const { t } = useTranslation()
  const autoLaunch = useSettingsStore((s) => s.autoLaunch)
  const setSettings = useSettingsStore((s) => s.setSettings)
  const [status, setStatus] = useState<BackgroundStatus | null>(null)
  useEffect(() => {
    let alive = true
    // the question on closing may have been answered while this was open
    const read = () =>
      void (window.electronAPI?.invoke('background:status') as Promise<BackgroundStatus> | undefined)
        ?.then((s) => alive && setStatus(s))
        .catch(() => {})
    read()
    window.addEventListener('focus', read)
    return () => {
      alive = false
      window.removeEventListener('focus', read)
    }
  }, [])
  const choose = (onClose: OnClose) =>
    void (window.electronAPI?.invoke('background:choose', onClose) as Promise<BackgroundStatus> | undefined)
      ?.then(setStatus)
      .catch(() => {})
  return (
    <Stack gap={size === 'xs' ? 'xs' : 'xl'}>
      {status && (
        <Switch
          size={size}
          label={t('Go on working when the window is closed')}
          description={
            status.asks
              ? t('Not chosen yet: closing the window will ask, if there is anything to go on with.')
              : t(
                  'Only if there are tasks, reactions, Telegram or the local API: the window is hidden then. Without them it closes as usual.'
                )
          }
          checked={status.stay}
          onChange={(e) => choose(e.currentTarget.checked ? 'stay' : 'quit')}
          data-testid="background-stay"
        />
      )}
      <Switch
        size={size}
        label={t('Launch at system startup')}
        description={t('Started so, with something to work on, it does not bring up the window.')}
        checked={autoLaunch}
        onChange={(e) => setSettings({ autoLaunch: e.currentTarget.checked })}
        data-testid="background-startup"
      />
    </Stack>
  )
}
