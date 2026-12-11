import { Flex, Text } from '@mantine/core'
import { IconNotes } from '@tabler/icons-react'
import { useRouterState } from '@tanstack/react-router'
import clsx from 'clsx'
import { useTranslation } from 'react-i18next'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { useNotes } from '@/hooks/useNotes'
import { router } from '@/router'
import { useUIStore } from '@/stores/uiStore'
import { ScalableIcon } from '../common/ScalableIcon'

/** The notes, pinned above the chats: one row that opens them */
export function NotesEntry() {
  const { t } = useTranslation()
  const isSmallScreen = useIsSmallScreen()
  const setShowSidebar = useUIStore((s) => s.setShowSidebar)
  const { notes } = useNotes()
  const selected = useRouterState({ select: (s) => s.location.pathname }) === '/notes'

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
      aria-label={t('Notes') ?? 'Notes'}
      onClick={() => {
        void router.navigate({ to: '/notes' })
        if (isSmallScreen) setShowSidebar(false)
      }}
    >
      <ScalableIcon icon={IconNotes} size={16} className="text-chatbox-tint-secondary" />
      <Text span flex={1} c="chatbox-primary" fw={selected ? 500 : undefined}>
        {t('Notes')}
      </Text>
      {notes.length > 0 && (
        <Text span size="xs" c="chatbox-tertiary">
          {notes.length}
        </Text>
      )}
    </Flex>
  )
}
