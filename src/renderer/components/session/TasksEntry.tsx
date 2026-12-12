import { Flex, Text } from '@mantine/core'
import { IconCalendarClock } from '@tabler/icons-react'
import { useRouterState } from '@tanstack/react-router'
import clsx from 'clsx'
import { useTranslation } from 'react-i18next'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { useTasks } from '@/hooks/useTasks'
import platform from '@/platform'
import { router } from '@/router'
import { useUIStore } from '@/stores/uiStore'
import { ScalableIcon } from '../common/ScalableIcon'

/** The scheduled tasks, pinned under the notes: one row that opens them (desktop only: the window runs them) */
export function TasksEntry() {
  const { t } = useTranslation()
  const isSmallScreen = useIsSmallScreen()
  const setShowSidebar = useUIStore((s) => s.setShowSidebar)
  const { tasks } = useTasks()
  const selected = useRouterState({ select: (s) => s.location.pathname }) === '/tasks'
  if (platform.type !== 'desktop') return null
  const active = tasks.filter((x) => x.enabled).length

  return (
    <Flex
      align="center"
      className={clsx(
        'cursor-pointer rounded-sm',
        isSmallScreen ? '' : selected ? 'bg-[var(--rebox-selected)]' : 'hover:bg-[var(--rebox-hover)]'
      )}
      mx="xs"
      px="xs"
      py={7}
      gap={10}
      role="link"
      aria-label={t('Tasks') ?? 'Tasks'}
      onClick={() => {
        void router.navigate({ to: '/tasks' })
        if (isSmallScreen) setShowSidebar(false)
      }}
    >
      <ScalableIcon icon={IconCalendarClock} size={16} className="text-chatbox-tint-secondary" />
      <Text span flex={1} c="chatbox-primary" fw={selected ? 500 : undefined}>
        {t('Tasks')}
      </Text>
      {active > 0 && (
        <Text span size="xs" c="chatbox-tertiary">
          {active}
        </Text>
      )}
    </Flex>
  )
}
