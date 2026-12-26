import { useCallback } from 'react'
import { useUIStore } from '@/stores/uiStore'
import { useIsSmallScreen } from './useScreenChange'

/**
 * To call when something is chosen in the sidebar's list (a chat, the notes, the tasks, the books): the sidebar is
 * closed on a narrow screen, where it covers the page, and on any screen when the user asked for that.
 */
export function useHideSidebarAfterChoice(): () => void {
  const isSmallScreen = useIsSmallScreen()
  const always = useUIStore((s) => s.hideSidebarAfterChoice)
  const setShowSidebar = useUIStore((s) => s.setShowSidebar)
  return useCallback(() => {
    if (isSmallScreen || always) setShowSidebar(false)
  }, [isSmallScreen, always, setShowSidebar])
}
