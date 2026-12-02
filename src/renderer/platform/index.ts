import DesktopPlatform from './desktop_platform'
import type { Platform } from './interfaces'
import TestPlatform from './test_platform'

/** Rebox runs only as the Electron desktop app; tests get an in-memory platform */
function initPlatform(): Platform {
  if (process.env.NODE_ENV === 'test') {
    return new TestPlatform()
  }
  if (typeof window === 'undefined' || !window.electronAPI) {
    throw new Error('Rebox runs only as the desktop app')
  }
  return new DesktopPlatform(window.electronAPI)
}

export default initPlatform()
