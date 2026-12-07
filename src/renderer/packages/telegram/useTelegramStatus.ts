import type { TelegramStatus } from '@shared/telegram'
import { useEffect, useState } from 'react'

/** The connector's state, live (null until the main process answers) */
export function useTelegramStatus(): TelegramStatus | null {
  const [status, setStatus] = useState<TelegramStatus | null>(null)
  useEffect(() => {
    const api = window.electronAPI
    if (!api) return
    let alive = true
    void (api.invoke('telegram:status') as Promise<TelegramStatus>).then((s) => alive && setStatus(s)).catch(() => {})
    const off = api.onTelegramStatus((s) => alive && setStatus(s))
    return () => {
      alive = false
      off()
    }
  }, [])
  return status
}
