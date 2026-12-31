import NiceModal from '@ebay/nice-modal-react'
import { ActionIcon, Flex, Tooltip } from '@mantine/core'
import {
  IconClearAll,
  IconCode,
  IconDeviceFloppy,
  IconDots,
  IconHistory,
  IconLayoutSidebarRight,
  IconSearch,
  IconTrash,
  IconViewportNarrow,
  IconViewportWide,
} from '@tabler/icons-react'
import { useSetAtom } from 'jotai'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsLargeScreen, useIsSmallScreen } from '@/hooks/useScreenChange'
import { router } from '@/router'
import * as atoms from '@/stores/atoms'
import { deleteSession, getSession } from '@/stores/chatStore'
import { clear as clearSession } from '@/stores/sessionActions'
import { artifactPanelStore, useArtifactPanel } from '@/stores/artifactPanelStore'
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
export default function Toolbar({ sessionId, artifactCount = 0 }: { sessionId: string; artifactCount?: number }) {
  const { t } = useTranslation()
  const isSmallScreen = useIsSmallScreen()
  const isLargeScreen = useIsLargeScreen()

  const openChatFind = useUIStore((s) => s.openChatFind)
  const setThreadHistoryDrawerOpen = useSetAtom(atoms.showThreadHistoryDrawerAtom)
  const widthFull = useUIStore((s) => s.widthFull)
  const panel = useArtifactPanel()
  const artifactsOpen = panel.open && panel.sessionId === sessionId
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

  // the hint of the menu's button would stick out from under the open menu
  const [menuOpened, setMenuOpened] = useState(false)

  const handleViewSessionJson = useCallback(async () => {
    const session = await getSession(sessionId)
    if (session) {
      await NiceModal.show('json-viewer', { title: t('Session Raw JSON'), data: session })
    }
  }, [sessionId, t])

  return !isSmallScreen ? (
    <Flex align="center" gap={4} className="controls">
      <Tooltip label={t('Find in this chat')} withArrow>
        <ActionIcon
          variant="subtle"
          size={ICON_BOX}
          color="chatbox-tertiary"
          aria-label={t('Find in this chat') ?? 'Find in this chat'}
          onClick={() => openChatFind(sessionId)}
        >
          <ScalableIcon icon={IconSearch} size={ICON_SIZE} strokeWidth={ICON_STROKE} />
        </ActionIcon>
      </Tooltip>

      {/* only in a chat that has artifacts, so the bar stays as it was otherwise */}
      {artifactCount > 0 && (
        <Tooltip label={artifactsOpen ? t('Hide') : t('Artifacts')} withArrow>
          <ActionIcon
            variant="subtle"
            size={ICON_BOX}
            color="chatbox-tertiary"
            onClick={() =>
              artifactsOpen ? artifactPanelStore.getState().hide() : artifactPanelStore.getState().show(sessionId, null)
            }
          >
            <ScalableIcon icon={IconLayoutSidebarRight} size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </ActionIcon>
        </Tooltip>
      )}

      {isLargeScreen && (
        <Tooltip label={t('Text width')} withArrow>
          <ActionIcon
            variant="subtle"
            size={ICON_BOX}
            color="chatbox-tertiary"
            aria-label={t('Text width') ?? ''}
            onClick={() => setWidthFull(!widthFull)}
          >
            <ScalableIcon
              icon={widthFull ? IconViewportNarrow : IconViewportWide}
              size={ICON_SIZE}
              strokeWidth={ICON_STROKE}
            />
          </ActionIcon>
        </Tooltip>
      )}

      <Tooltip label={t('Chapters')} withArrow>
        <ActionIcon
          variant="subtle"
          size={ICON_BOX}
          color="chatbox-tertiary"
          aria-label={t('Chapters') ?? ''}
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
      </Tooltip>

      <Tooltip label={t('More')} withArrow disabled={menuOpened}>
        <div>
          <ActionMenu
            onChange={setMenuOpened}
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
            <ActionIcon variant="subtle" size={ICON_BOX} color="chatbox-tertiary" aria-label={t('More') ?? ''}>
              <ScalableIcon icon={IconDots} size={ICON_SIZE} strokeWidth={ICON_STROKE} />
            </ActionIcon>
          </ActionMenu>
        </div>
      </Tooltip>
    </Flex>
  ) : (
    <Flex align="center" gap="xs">
      <ActionIcon
        variant="subtle"
        size={24}
        color="chatbox-secondary"
        aria-label={t('Find in this chat') ?? 'Find in this chat'}
        onClick={() => openChatFind(sessionId)}
      >
        <IconSearch strokeWidth={1.8} />
      </ActionIcon>
      <ActionMenu
        position="bottom-end"
        items={[
          {
            text: t('Chapters'),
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
