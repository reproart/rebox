import NiceModal from '@ebay/nice-modal-react'
import { ActionIcon, Flex, Loader, Text } from '@mantine/core'
import type { SessionMeta } from '@shared/types'
import { IconCopy, IconDots, IconEdit, IconStar, IconStarFilled, IconTrash } from '@tabler/icons-react'
import clsx from 'clsx'
import { memo, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { displayName } from '@shared/tags'
import { useHideSidebarAfterChoice } from '@/hooks/useHideSidebarAfterChoice'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { router } from '@/router'
import {
  deleteSession as deleteSessionStore,
  getSession,
  updateSession as updateSessionStore,
} from '@/stores/chatStore'
import { copyAndSwitchSession, switchCurrentSession } from '@/stores/sessionActions'
import { useUIStore } from '@/stores/uiStore'
import ActionMenu, { type ActionMenuItemProps } from '../ActionMenu'
import { AssistantAvatar } from '../common/Avatar'
import { ScalableIcon } from '../common/ScalableIcon'

export interface Props {
  session: SessionMeta
  selected: boolean
}

function SessionItem(props: Props) {
  const { session, selected } = props
  const { t } = useTranslation()
  const hideSidebar = useHideSidebarAfterChoice()
  // this chat was just clicked and is still being drawn
  const opening = useUIStore((s) => s.openingSessionId === session.id)
  const onClick = () => {
    switchCurrentSession(session.id, { showProgress: true })
    hideSidebar()
  }
  const isSmallScreen = useIsSmallScreen()
  // const smallSize = theme.typography.pxToRem(20)

  const [menuOpened, setMenuOpened] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const deletingRef = useRef(false)

  const actionMenuItems = useMemo<ActionMenuItemProps[]>(
    () => [
      {
        text: t('Edit'),
        icon: IconEdit,
        onClick: async () => {
          await NiceModal.show('session-settings', {
            session: await getSession(session.id),
          })
        },
      },
      {
        text: t('Copy'),
        icon: IconCopy,
        onClick: () => {
          copyAndSwitchSession(session)
        },
      },
      {
        text: session.starred ? t('Unstar') : t('Star'),
        icon: session.starred ? IconStarFilled : IconStar,
        onClick: () => {
          void updateSessionStore(session.id, { starred: !session.starred })
        },
      },
      { divider: true },
      {
        doubleCheck: true,
        text: t('Delete'),
        icon: IconTrash,
        disabled: deleting,
        onClick: async () => {
          if (deletingRef.current) {
            return
          }
          deletingRef.current = true
          setDeleting(true)
          try {
            await deleteSessionStore(session.id)
            // Only navigate if deleting the currently selected session
            if (selected) {
              router.navigate({ to: '/', replace: true })
            }
          } catch (error) {
            console.error('Failed to delete session:', error)
            deletingRef.current = false
            setDeleting(false)
          }
        },
      },
    ],
    [session, selected, t, deleting]
  )

  return (
    <Flex
      align="center"
      className={clsx(
        'cursor-pointer rounded-sm group/session-item',
        isSmallScreen ? '' : selected || opening ? 'bg-[var(--rebox-selected)]' : 'hover:bg-[var(--rebox-hover)]'
      )}
      mx="xs"
      px="xs"
      py={7}
      gap={10}
      onClick={onClick}
    >
      {/* only a custom avatar carries meaning; the default icon on every row was noise */}
      {(session.assistantAvatarKey || session.picUrl) && (
        <AssistantAvatar
          avatarKey={session.assistantAvatarKey}
          picUrl={session.picUrl}
          sessionType={session.type}
          size="sm"
          type="chat"
        />
      )}

      <Text span flex={1} lineClamp={1} c="chatbox-primary" fw={selected ? 500 : undefined}>
        {displayName(session.name)}
      </Text>

      {opening && (
        <Loader size={12} color="chatbox-tertiary" className="shrink-0" aria-label={t('Opening the chat…') as string} />
      )}

      <ActionMenu
        type="desktop"
        items={actionMenuItems}
        position="bottom-start"
        opened={menuOpened}
        onChange={(opened) => setMenuOpened(opened)}
      >
        <ActionIcon
          variant="transparent"
          size={20}
          color={session.starred ? 'chatbox-brand' : 'chatbox-tertiary'}
          className={isSmallScreen || session.starred || menuOpened ? '' : 'group-hover/session-item:visible invisible'}
          onClick={(event) => {
            event.stopPropagation()
            event.preventDefault()
          }}
        >
          {session.starred ? (
            <ScalableIcon icon={IconStar} className="text-inherit" size={16} />
          ) : (
            <ScalableIcon icon={IconDots} className="text-inherit" size={16} />
          )}
        </ActionIcon>
      </ActionMenu>
    </Flex>
  )
}

export default memo(SessionItem)
