import type { BackgroundStatus, OnClose } from '@shared/background'
import { type FC, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SwitchRow } from '@/components/settings/rows'
import { useSettingsStore } from '@/stores/settingsStore'

/**
 * What lets tasks, reactions, Telegram and the local API work while nobody looks: the window that is only hidden when it
 * is closed (see shared/background.ts), and starting with the computer. In the general settings and on the tasks page.
 */
export const BackgroundSwitches: FC = () => {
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
    <div>
      {status && (
        <SwitchRow
          name={t('Go on working when the window is closed')}
          hint={
            status.asks
              ? t('Not chosen yet: closing the window will ask, if there is anything to go on with.')
              : undefined
          }
          more={t(
            'Only if there are tasks, reactions, Telegram or the local API: the window is hidden then. Without them it closes as usual.'
          )}
          on={status.stay}
          onChange={(stay) => choose(stay ? 'stay' : 'quit')}
          testId="background-stay"
        />
      )}
      <SwitchRow
        name={t('Launch at system startup')}
        more={t('Started so, with something to work on, it does not bring up the window.')}
        on={!!autoLaunch}
        onChange={(on) => setSettings({ autoLaunch: on })}
        testId="background-startup"
      />
    </div>
  )
}
