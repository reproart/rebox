import { Flex, Text } from '@mantine/core'
import { IconBook2 } from '@tabler/icons-react'
import { useRouterState } from '@tanstack/react-router'
import clsx from 'clsx'
import { useTranslation } from 'react-i18next'
import { useHideSidebarAfterChoice } from '@/hooks/useHideSidebarAfterChoice'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import platform from '@/platform'
import { router } from '@/router'
import { useUIStore } from '@/stores/uiStore'
import { ScalableIcon } from '../common/ScalableIcon'

/** The books (EPUB), pinned under the tasks: one row that opens the list of them (desktop only: the main process reads them) */
export function BooksEntry() {
  const { t } = useTranslation()
  const isSmallScreen = useIsSmallScreen()
  const hideSidebar = useHideSidebarAfterChoice()
  const count = useUIStore((s) => s.recentBooks.length)
  const selected = useRouterState({ select: (s) => s.location.pathname }) === '/books'
  if (platform.type !== 'desktop') return null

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
      aria-label={t('Books') ?? 'Books'}
      data-testid="books-entry"
      onClick={() => {
        void router.navigate({ to: '/books' })
        hideSidebar()
      }}
    >
      <ScalableIcon icon={IconBook2} size={16} className="text-chatbox-tint-secondary" />
      <Text span flex={1} c="chatbox-primary" fw={selected ? 500 : undefined}>
        {t('Books')}
      </Text>
      {count > 0 && (
        <Text span size="xs" c="chatbox-tertiary">
          {count}
        </Text>
      )}
    </Flex>
  )
}
