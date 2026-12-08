import NiceModal from '@ebay/nice-modal-react'
import { ActionIcon, Flex, Tooltip } from '@mantine/core'
import {
  IconClearAll,
  IconCode,
  IconDeviceFloppy,
  IconDots,
  IconHistory,
  IconSearch,
  IconTrash,
  IconViewportNarrow,
  IconViewportWide,
} from '@tabler/icons-react'
import { useSetAtom } from 'jotai'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsLargeScreen, useIsSmallScreen } from '@/hooks/useScreenChange'
import { router } from '@/router'
import * as atoms from '@/stores/atoms'
import { deleteSession, getSession } from '@/stores/chatStore'
import { clear as clearSession } from '@/stores/sessionActions'
import { useUIStore } from '@/stores/uiStore'
import ActionMenu from '../ActionMenu'
import { ScalableIcon } from '../common/ScalableIcon'
import Broom from '../icons/Broom'

// Rebox: the header's icons are small and light, so that the title bar does not compete with the text
const ICON_BOX = 26
const ICON_SIZE = 18
const ICON_STROKE = 1.5

/**
 * 顶部标题工具栏（右侧）
 * @returns
 */
export default function Toolbar({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation()
  const isSmallScreen = useIsSmallScreen()
  const isLargeScreen = useIsLargeScreen()

  const setOpenSearchDialog = useUIStore((s) => s.setOpenSearchDialog)
  const setThreadHistoryDrawerOpen = useSetAtom(atoms.showThreadHistoryDrawerAtom)
  const widthFull = useUIStore((s) => s.widthFull)
  const setWidthFull = useUIStore((s) => s.setWidthFull)

  const handleExportAndSave = () => {
    NiceModal.show('export-chat')
  }
  const handleSessionClean = () => {
    void clearSession(sessionId)
  }
  const handleSessionDelete = async () => {
    try {
      await deleteSession(sessionId)
      router.navigate({ to: '/', replace: true })
    } catch (error) {
      console.error('Failed to delete session:', error)
    }
  }

  const handleViewSessionJson = useCallback(async () => {
    const session = await getSession(sessionId)
    if (session) {
      await NiceModal.show('json-viewer', { title: t('Session Raw JSON'), data: session })
    }
  }, [sessionId, t])

  return !isSmallScreen ? (
    <Flex align="center" gap={4} className="controls">
      <Tooltip label={t('Search')} withArrow>
        <ActionIcon variant="subtle" size={ICON_BOX} color="chatbox-tertiary" onClick={() => setOpenSearchDialog(true)}>
          <ScalableIcon icon={IconSearch} size={ICON_SIZE} strokeWidth={ICON_STROKE} />
        </ActionIcon>
      </Tooltip>

      {isLargeScreen && (
        <ActionIcon variant="subtle" size={ICON_BOX} color="chatbox-tertiary" onClick={() => setWidthFull(!widthFull)}>
          <ScalableIcon
            icon={widthFull ? IconViewportNarrow : IconViewportWide}
            size={ICON_SIZE}
            strokeWidth={ICON_STROKE}
          />
        </ActionIcon>
      )}

      <ActionIcon
        variant="subtle"
        size={ICON_BOX}
        color="chatbox-tertiary"
        onClick={() => setThreadHistoryDrawerOpen(true)}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width={ICON_SIZE}
          height={ICON_SIZE}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={ICON_STROKE}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="lucide lucide-table-of-contents-icon lucide-table-of-contents"
        >
          <path d="M16 5H3" />
          <path d="M16 12H3" />
          <path d="M16 19H3" />
          <path d="M21 5h.01" />
          <path d="M21 12h.01" />
          <path d="M21 19h.01" />
        </svg>
      </ActionIcon>

      <ActionMenu
        position="bottom-end"
        items={[
          {
            text: t('Export Chat'),
            icon: IconDeviceFloppy,
            onClick: handleExportAndSave,
          },
          ...(process.env.NODE_ENV === 'development'
            ? [
                {
                  text: t('View Session JSON'),
                  icon: IconCode,
                  onClick: handleViewSessionJson,
                },
              ]
            : []),
          {
            divider: true,
          },
          {
            doubleCheck: {
              color: 'chatbox-error',
            },
            text: t('Clear All Messages'),
            icon: Broom,
            color: 'chatbox-primary',
            onClick: handleSessionClean,
          },
          {
            doubleCheck: {
              color: 'chatbox-error',
            },
            text: t('Delete Current Session'),
            icon: IconTrash,
            color: 'chatbox-primary',
            onClick: handleSessionDelete,
          },
        ]}
      >
        <ActionIcon variant="subtle" size={ICON_BOX} color="chatbox-tertiary">
          <ScalableIcon icon={IconDots} size={ICON_SIZE} strokeWidth={ICON_STROKE} />
        </ActionIcon>
      </ActionMenu>
    </Flex>
  ) : (
    <Flex align="center" gap="xs">
      <ActionIcon variant="subtle" size={24} color="chatbox-secondary" onClick={() => setOpenSearchDialog(true)}>
        <IconSearch strokeWidth={1.8} />
      </ActionIcon>
      <ActionMenu
        position="bottom-end"
        items={[
          {
            text: t('Thread History'),
            icon: IconHistory,
            onClick: () => setThreadHistoryDrawerOpen(true),
          },

          {
            text: t('Export Chat'),
            icon: IconDeviceFloppy,
            onClick: handleExportAndSave,
          },
          ...(process.env.NODE_ENV === 'development'
            ? [
                {
                  text: t('View Session JSON'),
                  icon: IconCode,
                  onClick: handleViewSessionJson,
                },
              ]
            : []),
          {
            divider: true,
          },
          {
            doubleCheck: {
              color: 'chatbox-error',
            },
            text: t('Clear All Messages'),
            icon: IconClearAll,
            color: 'chatbox-primary',
            onClick: handleSessionClean,
          },
          {
            doubleCheck: {
              color: 'chatbox-error',
            },
            text: t('Delete Current Session'),
            icon: IconTrash,
            color: 'chatbox-primary',
            onClick: handleSessionDelete,
          },
        ]}
      >
        <ActionIcon variant="subtle" size={24} color="chatbox-secondary">
          <IconDots strokeWidth={1.8} />
        </ActionIcon>
      </ActionMenu>
    </Flex>
  )
}
