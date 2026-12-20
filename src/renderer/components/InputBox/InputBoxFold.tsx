import { ActionIcon, Box, Tooltip } from '@mantine/core'
import { IconChevronDown, IconChevronUp, IconPlayerStopFilled } from '@tabler/icons-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { getOS } from '@/packages/navigator'
import { useUIStore } from '@/stores/uiStore'

/** "Ctrl+Shift+R", or "⌘⇧R" on a Mac: the keys that fold the input box (see hooks/useShortcut.tsx) */
export function foldShortcutLabel(): string {
  return getOS() === 'Mac' ? '⌘⇧R' : 'Ctrl+Shift+R'
}

/**
 * The reading mode: a small handle in the middle of the input box's top edge folds the box away, so that nothing but
 * the chat is left on the page, like in a book reader. Folded, a thin bar with the same handle is all that remains
 * (and a stop button while an answer is being written). The box stays mounted, only hidden: a draft is not lost.
 */
export function InputBoxFold(props: { children: ReactNode; generating: boolean; onStop: () => void }) {
  const { children, generating, onStop } = props
  const { t } = useTranslation()
  const isSmallScreen = useIsSmallScreen()
  const collapsed = useUIStore((s) => s.inputCollapsed) && !isSmallScreen
  const setCollapsed = useUIStore((s) => s.setInputCollapsed)

  // a phone-like layout has its own compact box: no reading mode there
  if (isSmallScreen) return <>{children}</>

  const label = collapsed ? t('Show the input box') : t('Hide the input box (reading mode)')
  const handle = (
    <Tooltip label={`${label} · ${foldShortcutLabel()}`} position="top" openDelay={400} withArrow>
      <ActionIcon
        variant="subtle"
        color="chatbox-tertiary"
        size={16}
        radius="xl"
        aria-label={label}
        data-testid="input-fold-handle"
        onClick={() => setCollapsed(!collapsed)}
      >
        {collapsed ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
      </ActionIcon>
    </Tooltip>
  )

  return (
    <Box className="relative group/fold">
      <div hidden={collapsed} data-testid="input-box-holder">
        {children}
      </div>
      {collapsed ? (
        <div className="flex items-center justify-center gap-2 h-6" data-testid="input-folded-bar">
          {handle}
          {generating && (
            <Tooltip label={t('Stop generating')} withArrow>
              <ActionIcon
                variant="light"
                color="chatbox-error"
                size={16}
                radius="xl"
                aria-label={t('Stop generating')}
                onClick={onStop}
              >
                <IconPlayerStopFilled size={10} />
              </ActionIcon>
            </Tooltip>
          )}
        </div>
      ) : (
        // on the edge of the frame, half above it; faint until the pointer is near
        <div className="absolute left-1/2 -translate-x-1/2 z-20 opacity-40 hover:opacity-100 group-hover/fold:opacity-100 transition-opacity -top-2">
          {handle}
        </div>
      )}
    </Box>
  )
}
