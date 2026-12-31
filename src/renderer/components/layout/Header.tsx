import { ActionIcon, Badge, Flex, Text, Tooltip } from '@mantine/core'
import type { Session } from '@shared/types'
import { IconBook2, IconLayoutSidebarLeftExpand, IconMenu2 } from '@tabler/icons-react'
import clsx from 'clsx'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import useNeedRoomForWinControls from '@/hooks/useNeedRoomForWinControls'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { scheduleGenerateNameAndThreadName, scheduleGenerateThreadName } from '@/stores/sessionActions'
import * as settingActions from '@/stores/settingActions'
import { displayName, nameWithoutTags } from '@shared/tags'
import { threadBadgeName } from '@/utils/session-utils'
import { useUIStore } from '@/stores/uiStore'
import Divider from '../common/Divider'
import Toolbar from './Toolbar'
import WindowControls from './WindowControls'

export default function Header(props: { session: Session }) {
  const showSidebar = useUIStore((s) => s.showSidebar)
  const setShowSidebar = useUIStore((s) => s.setShowSidebar)

  const { t } = useTranslation()
  const isSmallScreen = useIsSmallScreen()
  const { needRoomForMacWindowControls } = useNeedRoomForWinControls()

  const { session: currentSession } = props
  // the thread's name next to the title: only in a chat with several threads (see threadBadgeName)
  const threadBadge = threadBadgeName(currentSession)

  useEffect(() => {
    const autoGenerateTitle = settingActions.getAutoGenerateTitle()
    if (!autoGenerateTitle) {
      return
    }

    const hasGeneratingMessage = currentSession.messages.some((msg) => msg.generating)

    if (hasGeneratingMessage || currentSession.messages.length < 2) {
      return
    }

    // a chat begun from a tag has it already: "Untitled #work"
    if (nameWithoutTags(currentSession.name) === 'Untitled') {
      scheduleGenerateNameAndThreadName(currentSession.id)
    } else if (!currentSession.threadName) {
      scheduleGenerateThreadName(currentSession.id)
    }
  }, [currentSession])

  return (
    <>
      <Flex
        h={isSmallScreen ? 48 : undefined}
        align="center"
        px="md"
        className={clsx('flex-none title-bar', isSmallScreen ? 'bg-chatbox-background-primary' : 'app-titlebar')}
      >
        {(!showSidebar || isSmallScreen) && (
          <Flex align="center" className={needRoomForMacWindowControls ? 'pl-20' : ''}>
            <ActionIcon
              className="controls"
              variant="subtle"
              size={isSmallScreen ? 24 : 20}
              color={isSmallScreen ? 'chatbox-secondary' : 'chatbox-tertiary'}
              mr="xs"
              onClick={() => setShowSidebar(!showSidebar)}
            >
              {isSmallScreen ? <IconMenu2 /> : <IconLayoutSidebarLeftExpand />}
            </ActionIcon>
          </Flex>
        )}

        <Flex
          align="center"
          flex={1}
          className="min-w-0"
          {...(isSmallScreen ? { justify: 'center', pl: 28, pr: 8 } : {})}
        >
          {/* On a desktop a double click on the title shows or hides the sidebar. The text is not a part of the
              window's drag area (a double click there would maximise the window instead); the rest of the bar is. */}
          <Text
            fw={500}
            size="15px"
            lineClamp={1}
            {...(isSmallScreen
              ? {}
              : {
                  className: 'controls select-none',
                  title: t('Double click: show or hide the sidebar'),
                  onDoubleClick: () => setShowSidebar(!showSidebar),
                })}
          >
            {currentSession?.name ? displayName(currentSession.name) : currentSession?.name}
          </Text>
          {threadBadge && (
            <Badge
              size="xs"
              variant="light"
              color="gray"
              ml={6}
              maw={180}
              className="flex-shrink-0"
              classNames={{ label: 'truncate' }}
            >
              {threadBadge}
            </Badge>
          )}
        </Flex>

        {currentSession.book && (
          <Tooltip
            label={`${t('A book is attached: the model can look in it.')} ${currentSession.book.path}`}
            withArrow
            openDelay={400}
          >
            <Badge
              size="xs"
              variant="light"
              color="gray"
              mr={8}
              maw={200}
              className="flex-shrink-0"
              leftSection={<IconBook2 size={11} />}
              classNames={{ label: 'truncate' }}
              data-testid="chat-book-badge"
            >
              {currentSession.book.title}
            </Badge>
          </Tooltip>
        )}

        <Toolbar sessionId={currentSession.id} artifactCount={currentSession.artifacts?.length ?? 0} />

        <WindowControls className="-mr-4 ml-2" />
      </Flex>

      {/* on a desktop the tint of the bar is the border */}
      {isSmallScreen && <Divider />}
    </>
  )
}
