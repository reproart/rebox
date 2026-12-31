import { useTranslation } from 'react-i18next'
import { activityGroup } from '@/utils/session-groups'

/** 08:31 today, "Yesterday", else the day; a moment to come has its time too */
export function useWhen() {
  const { t, i18n } = useTranslation()
  return (at: number, now = new Date()) => {
    const date = new Date(at)
    const time = date.toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })
    if (date.toDateString() === now.toDateString()) return time
    const day = date.toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' })
    if (at > now.getTime()) return `${day}, ${time}`
    return activityGroup(at, now) === 'yesterday' ? t('Yesterday') : day
  }
}
