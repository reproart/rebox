import NiceModal from '@ebay/nice-modal-react'
import { ActionIcon, Box, Button, Flex, NavLink, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core'
import SwipeableDrawer from '@mui/material/SwipeableDrawer'
import {
  IconArchive,
  IconCirclePlus,
  IconCode,
  IconDownload,
  IconHelpCircle,
  IconInfoCircle,
  IconLayoutSidebarLeftCollapse,
  IconMessageChatbot,
  IconPhotoPlus,
  IconRefresh,
  IconSearch,
  IconSettingsFilled,
  IconX,
} from '@tabler/icons-react'
import { useNavigate } from '@tanstack/react-router'
import clsx from 'clsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Divider from './components/common/Divider'
import { ScalableIcon } from './components/common/ScalableIcon'
import SessionAttachmentRagDevPane from './components/dev/SessionAttachmentRagDevPane'
import ThemeSwitchButton from './components/dev/ThemeSwitchButton'
import SessionList from './components/session/SessionList'
import { FilesButton } from './components/session/FilesButton'
import { NotesEntry } from './components/session/NotesEntry'
import { BooksEntry } from './components/session/BooksEntry'
import { TasksEntry } from './components/session/TasksEntry'
import { ActiveTagFilter, TagFilterButton } from './components/session/TagFilter'
import { FORCE_ENABLE_DEV_PAGES } from './dev/devToolsConfig'
import useNeedRoomForMacWinControls from './hooks/useNeedRoomForWinControls'
import { useIsSmallScreen, useSidebarWidth } from './hooks/useScreenChange'
import useVersion from './hooks/useVersion'
import { navigateToSettings } from './modals/Settings'
import { trackingEvent } from './packages/event'
import platform from './platform'
import { settingsStore, useLanguage } from './stores/settingsStore'
import { useUIStore } from './stores/uiStore'
import { installUpdate, showUpdateInFolder, useUpdateStore } from './stores/updateStore'
import { CHATBOX_BUILD_PLATFORM, CHATBOX_BUILD_TARGET } from './variables'
import { BRAND } from '@shared/brand'

export default function Sidebar() {
  const { t } = useTranslation()
  const versionHook = useVersion()
  const language = useLanguage()
  const navigate = useNavigate()
  const showSidebar = useUIStore((s) => s.showSidebar)
  const setShowSidebar = useUIStore((s) => s.setShowSidebar)
  const setSidebarWidth = useUIStore((s) => s.setSidebarWidth)
  const setOpenSearchDialog = useUIStore((s) => s.setOpenSearchDialog)

  const sessionListViewportRef = useRef<HTMLDivElement>(null)

  const sidebarWidth = useSidebarWidth()
  const footerObserver = useRef<ResizeObserver | null>(null)

  // Narrow sidebar: hide the "Settings" label instead of letting the icons run into the next block.
  // A callback ref, so it works whenever the row is mounted; it re-runs when the language (and so the
  // label's width) changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `language` is the trigger, not a value used inside
  const footerRowRef = useCallback(
    (row: HTMLDivElement | null) => {
      footerObserver.current?.disconnect()
      footerObserver.current = null
      if (!row) return
      const update = () => {
        const label = row.querySelector<HTMLElement>('.mantine-NavLink-label')
        const body = row.querySelector<HTMLElement>('.mantine-NavLink-body')
        if (!label || !body) return
        // the text's own width against the room its box has (the label itself is inline: no width of its own)
        const range = document.createRange()
        range.selectNodeContents(label)
        row.dataset.labelClipped = String(range.getBoundingClientRect().width > body.clientWidth + 0.5)
      }
      footerObserver.current = new ResizeObserver(update)
      footerObserver.current.observe(row)
      // the label's room also changes when the icons beside it appear or the font loads
      for (const child of Array.from(row.children)) footerObserver.current.observe(child)
      update()
      // once more after the first layout, when the widths are final
      requestAnimationFrame(update)
    },
    [language]
  )

  const isSmallScreen = useIsSmallScreen()

  const [isResizing, setIsResizing] = useState(false)
  const [showDevPane, setShowDevPane] = useState(false)
  const resizeStartX = useRef<number>(0)
  const resizeStartWidth = useRef<number>(0)
  const showDebugDevPane =
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('debug') === 'true'

  const { needRoomForMacWindowControls } = useNeedRoomForMacWinControls()

  const handleCreateNewSession = useCallback(() => {
    navigate({ to: `/` })

    if (isSmallScreen) {
      setShowSidebar(false)
    }
    trackingEvent('create_new_conversation', { event_category: 'user' })
  }, [navigate, setShowSidebar, isSmallScreen])

  const handleCreateNewPictureSession = useCallback(() => {
    navigate({ to: '/image-creator' })
    if (isSmallScreen) {
      setShowSidebar(false)
    }
    trackingEvent('open_image_creator', { event_category: 'user' })
  }, [isSmallScreen, setShowSidebar, navigate])

  const handleResizeStart = useCallback(
    (e: React.MouseEvent) => {
      if (isSmallScreen) return
      e.preventDefault()
      e.stopPropagation()
      setIsResizing(true)
      resizeStartX.current = e.clientX
      resizeStartWidth.current = sidebarWidth
    },
    [isSmallScreen, sidebarWidth]
  )

  useEffect(() => {
    if (!isResizing) return

    const handleMouseMove = (e: MouseEvent) => {
      const isRTL = language === 'ar'
      const deltaX = isRTL ? resizeStartX.current - e.clientX : e.clientX - resizeStartX.current
      const newWidth = Math.max(200, Math.min(500, resizeStartWidth.current + deltaX))
      setSidebarWidth(newWidth)
    }

    const handleMouseUp = () => {
      setIsResizing(false)
    }

    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)

    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }
  }, [isResizing, language, setSidebarWidth])

  return (
    <SwipeableDrawer
      anchor={language === 'ar' ? 'right' : 'left'}
      variant={isSmallScreen ? 'temporary' : 'persistent'}
      open={showSidebar}
      onClose={() => setShowSidebar(false)}
      onOpen={() => setShowSidebar(true)}
      ModalProps={{
        keepMounted: true, // Better open performance on mobile.
        disableEnforceFocus: true, // 关闭 focus trap，避免在侧边栏打开时弹出的 modal 中 input 无法点击
      }}
      sx={{
        '& .MuiDrawer-paper': {
          backgroundColor: isSmallScreen ? undefined : 'transparent',
          backgroundImage: 'none',
          boxSizing: 'border-box',
          width: isSmallScreen ? '75vw' : sidebarWidth,
          maxWidth: '75vw',
        },
      }}
      SlideProps={language === 'ar' ? { direction: 'left' } : undefined}
      PaperProps={
        language === 'ar' ? { sx: { direction: 'rtl', overflowY: 'initial' } } : { sx: { overflowY: 'initial' } }
      }
      disableSwipeToOpen={CHATBOX_BUILD_PLATFORM !== 'ios'} // 只在iOS设备上启用SwipeToOpen
    >
      <Stack
        h="100%"
        gap={0}
        pt="var(--mobile-safe-area-inset-top, 0px)"
        pb="var(--mobile-safe-area-inset-bottom, 0px)"
        className="relative"
      >
        {needRoomForMacWindowControls && <Box className="title-bar flex-none" h="var(--rebox-titlebar-height)" />}
        <Flex
          align="center"
          justify="space-between"
          px="md"
          {...(needRoomForMacWindowControls ? { py: 'sm' } : { h: 'var(--rebox-titlebar-height)' })}
        >
          <Flex align="center" gap="sm">
            {/* in the place of the app icon: the button that opens the sidebar again sits at the same spot */}
            <Tooltip label={t('Collapse')} openDelay={300} withArrow>
              <ActionIcon
                variant="subtle"
                color="chatbox-tertiary"
                size={20}
                aria-label={t('Collapse') ?? 'Collapse'}
                onClick={() => setShowSidebar(false)}
              >
                <IconLayoutSidebarLeftCollapse />
              </ActionIcon>
            </Tooltip>
            {/* the start screen; "About" has its own icon at the bottom */}
            <UnstyledButton
              aria-label={t('Start screen') ?? 'Start screen'}
              data-testid="home-button"
              onClick={() => {
                void navigate({ to: '/', search: { home: true } })
                if (isSmallScreen) setShowSidebar(false)
              }}
            >
              <Text span c="chatbox-secondary" size="xl" lh={1.2} fw="700">
                {BRAND.name}
              </Text>
            </UnstyledButton>
            {FORCE_ENABLE_DEV_PAGES && <ThemeSwitchButton size="xs" />}
          </Flex>

          <Flex align="center" gap="xs">
            <>
              <Tooltip label={t('Search')} openDelay={300} withArrow>
                <ActionIcon
                  variant="subtle"
                  color="chatbox-tertiary"
                  size={20}
                  aria-label={t('Search') ?? 'Search'}
                  onClick={() => setOpenSearchDialog(true, true)}
                >
                  <IconSearch />
                </ActionIcon>
              </Tooltip>
              <TagFilterButton />
              <Tooltip label={t('Clear Conversation List')} openDelay={300} withArrow>
                <ActionIcon
                  variant="subtle"
                  color="chatbox-tertiary"
                  size={20}
                  aria-label={t('Clear Conversation List') ?? 'Clear Conversation List'}
                  onClick={() => NiceModal.show('clear-session-list')}
                >
                  <IconArchive />
                </ActionIcon>
              </Tooltip>
            </>
          </Flex>
        </Flex>

        <NotesEntry />
        <TasksEntry />
        <BooksEntry />
        <ActiveTagFilter />
        <SessionList sessionListViewportRef={sessionListViewportRef} />

        <SidebarUpdateBanner />

        <Stack gap={0} px="xs" pb={isSmallScreen ? 'md' : 'sm'}>
          <Divider />
          <Stack gap="xs" pt="xs" mb="xs">
            <Flex gap="xs">
              <Button variant="light" flex={1} data-testid="new-chat-button" onClick={handleCreateNewSession}>
                <ScalableIcon icon={IconCirclePlus} className="mr-2" />
                {t('New Chat')}
              </Button>
              <Tooltip label={t('Create Image')} openDelay={300}>
                <ActionIcon
                  variant="light"
                  size="input-sm"
                  aria-label={t('Create Image') ?? 'Create Image'}
                  data-testid="new-image-button"
                  onClick={handleCreateNewPictureSession}
                >
                  <ScalableIcon icon={IconPhotoPlus} size={18} />
                </ActionIcon>
              </Tooltip>
            </Flex>
          </Stack>

          {/* One compact row in a card like the input box, so their bottom rows line up */}
          <Flex
            ref={footerRowRef}
            align="center"
            gap={2}
            className="rounded-2xl px-1.5 py-0.5 [&[data-label-clipped=true]_.mantine-NavLink-label]:invisible"
            style={{
              background: 'var(--rebox-surface)',
              border: '1px solid var(--rebox-surface-border)',
              boxShadow: 'var(--rebox-surface-shadow)',
            }}
          >
            <NavLink
              c="chatbox-secondary"
              className="rounded"
              label={t('Settings')}
              title={String(t('Settings'))}
              // the label gives way to the icons: it is shown whole or not at all. The empty box before it lets a
              // label that does not fit go to the next line, which the height of one line hides.
              classNames={{ body: "h-5 leading-5 before:inline-block before:w-px before:content-['']" }}
              leftSection={<ScalableIcon icon={IconSettingsFilled} size={18} />}
              onClick={() => {
                navigateToSettings()
                if (isSmallScreen) setShowSidebar(false)
              }}
              variant="light"
              p="xs"
              style={{ flex: 1 }}
              styles={{
                root: { minWidth: 0 },
                body: { minWidth: 0, overflow: 'hidden' },
                label: { display: 'inline-block', whiteSpace: 'nowrap', overflow: 'visible' },
              }}
            />
            <FilesButton />
            <Tooltip label={t('My Copilots')} openDelay={300}>
              <ActionIcon
                variant="subtle"
                color="chatbox-tertiary"
                size={32}
                aria-label={t('My Copilots') ?? 'My Copilots'}
                onClick={() => {
                  navigate({ to: '/copilots' })
                  if (isSmallScreen) setShowSidebar(false)
                }}
              >
                <ScalableIcon icon={IconMessageChatbot} size={18} />
              </ActionIcon>
            </Tooltip>
            {!versionHook.isExceeded && (
              <Tooltip label={t('Help')} openDelay={300}>
                <ActionIcon
                  variant="subtle"
                  color="chatbox-secondary"
                  size={32}
                  aria-label={t('Help') ?? 'Help'}
                  onClick={() => {
                    navigate({ to: '/manual' })
                    if (isSmallScreen) setShowSidebar(false)
                  }}
                >
                  <ScalableIcon icon={IconHelpCircle} size={18} />
                </ActionIcon>
              </Tooltip>
            )}
            {FORCE_ENABLE_DEV_PAGES && (
              <Tooltip label="Dev Tools" openDelay={300}>
                <ActionIcon
                  variant="subtle"
                  color="chatbox-secondary"
                  size={32}
                  aria-label="Dev Tools"
                  onClick={() => navigate({ to: '/dev' })}
                >
                  <ScalableIcon icon={IconCode} size={18} />
                </ActionIcon>
              </Tooltip>
            )}
            <Tooltip
              label={`${t('About')}${/\d/.test(versionHook.version) ? ` (${versionHook.version})` : ''}`}
              openDelay={300}
            >
              <div>
                <AboutIcon versionHook={versionHook} navigate={navigate} setShowSidebar={setShowSidebar} />
              </div>
            </Tooltip>
          </Flex>
        </Stack>
        {!isSmallScreen && (
          <Box
            onMouseDown={handleResizeStart}
            className={clsx(
              `sidebar-resizer absolute top-0 bottom-0 w-1 cursor-col-resize z-[1] bg-chatbox-border-primary opacity-0 hover:opacity-70 transition-opacity duration-200`,
              language === 'ar' ? '-left-1' : '-right-1'
            )}
          />
        )}
        {showDebugDevPane && (
          <>
            <Button
              size="xs"
              variant="filled"
              color="dark"
              leftSection={<ScalableIcon icon={IconCode} size={14} />}
              className={clsx('absolute z-[2] shadow-md', isSmallScreen ? 'bottom-20 right-3' : 'bottom-3 right-3')}
              onClick={() => setShowDevPane(true)}
            >
              Dev
            </Button>
            <SessionAttachmentRagDevPane opened={showDevPane} onClose={() => setShowDevPane(false)} />
          </>
        )}
      </Stack>
    </SwipeableDrawer>
  )
}

/**
 * Desktop: shows a banner while a newer GitHub release is available, downloading, or ready to install.
 * Not shown on mobile (mobile uses dot indicator on About link).
 */
function SidebarUpdateBanner() {
  const isMobile = CHATBOX_BUILD_TARGET === 'mobile_app'
  if (isMobile) return null
  return <SidebarUpdateBannerInner />
}

function SidebarUpdateBannerInner() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const status = useUpdateStore((s) => s.status)
  const version = useUpdateStore((s) => s.version)
  const progress = useUpdateStore((s) => s.progress)
  const installMode = useUpdateStore((s) => s.installMode)
  const dismissedVersion = useUpdateStore((s) => s.dismissedVersion)
  const dismiss = useUpdateStore((s) => s.dismiss)

  if (!version || !['available', 'downloading', 'downloaded'].includes(status)) return null
  if (status === 'available' && dismissedVersion === version) return null

  const openAbout = () => navigate({ to: '/about' })
  const label =
    status === 'available'
      ? t('Update available: v{{version}}', { version })
      : status === 'downloading'
        ? t('Downloading v{{version}}… {{percent}}%', { version, percent: progress })
        : `${t('Update ready to install')} (v${version})`
  const onClick = status === 'downloaded' ? (installMode === 'folder' ? showUpdateInFolder : installUpdate) : openAbout

  return (
    <Box px="xs" pb={4}>
      <Flex
        align="center"
        gap="xs"
        px="sm"
        py={6}
        className="rounded-md cursor-pointer bg-chatbox-background-brand-secondary"
        onClick={onClick}
      >
        <ScalableIcon
          icon={status === 'downloaded' ? IconRefresh : IconDownload}
          size={16}
          className="text-chatbox-brand flex-shrink-0"
        />
        <Text size="sm" c="chatbox-brand" lineClamp={1} flex={1}>
          {label}
        </Text>
        {status === 'available' && (
          <ActionIcon
            variant="subtle"
            color="chatbox-brand"
            size={18}
            aria-label={t('Dismiss')}
            onClick={(e) => {
              e.stopPropagation()
              dismiss()
            }}
          >
            <ScalableIcon icon={IconX} size={14} />
          </ActionIcon>
        )}
      </Flex>
    </Box>
  )
}

/**
 * About NavLink with update dot indicator.
 * Desktop: shows dot when electron-updater detects update (downloaded/available).
 * Mobile: shows dot when remote API says needCheckUpdate.
 */
function useShowUpdateDot(versionHook: ReturnType<typeof useVersion>) {
  const updateStatus = useUpdateStore((s) => s.status)
  const isMobile = CHATBOX_BUILD_TARGET === 'mobile_app'
  return isMobile
    ? versionHook.needCheckUpdate
    : updateStatus === 'available' || updateStatus === 'downloading' || updateStatus === 'downloaded'
}

/**
 * About icon with the update dot indicator.
 */
function AboutIcon({
  versionHook,
  navigate,
  setShowSidebar,
}: {
  versionHook: ReturnType<typeof useVersion>
  navigate: ReturnType<typeof useNavigate>
  setShowSidebar: (v: boolean) => void
}) {
  const { t } = useTranslation()
  const showDot = useShowUpdateDot(versionHook)
  const isSmallScreen = useIsSmallScreen()

  return (
    <Box className="relative">
      <ActionIcon
        variant="subtle"
        color="chatbox-tertiary"
        size={32}
        aria-label={t('About') ?? 'About'}
        onClick={() => {
          navigate({ to: '/about' })
          if (isSmallScreen) setShowSidebar(false)
        }}
      >
        <ScalableIcon icon={IconInfoCircle} size={18} />
      </ActionIcon>
      {showDot && (
        <Box w={8} h={8} bg="chatbox-brand" className="absolute -top-0.5 -right-0.5" style={{ borderRadius: '50%' }} />
      )}
    </Box>
  )
}
