import type { UpdateAvailablePayload, UpdateDownloadedPayload, UpdateInstallMode } from '@shared/electron-types'
import { t } from 'i18next'
import { create } from 'zustand'
import platform from '@/platform'

export const REBOX_RELEASES_URL = 'https://github.com/reproart/rebox/releases'
const DISMISSED_KEY = 'rebox-update-dismissed'

export type UpdateStatus = 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'downloaded' | 'error'

interface UpdateState {
  status: UpdateStatus
  progress: number
  version: string | null
  error: string | null
  /** the sidebar banner stays hidden for this version (the About page still offers it) */
  dismissedVersion: string | null
  releaseUrl: string | null
  /** null when the release has no build for this platform */
  assetName: string | null
  assetSize: number | null
  /** the build has no checksum, so only the release page is offered */
  unverified: boolean
  installMode: UpdateInstallMode | null
}

interface UpdateActions {
  dismiss(): void
}

function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY)
  } catch {
    return null
  }
}

export const useUpdateStore = create<UpdateState & UpdateActions>((set, get) => ({
  status: 'idle',
  progress: 0,
  version: null,
  error: null,
  dismissedVersion: readDismissed(),
  releaseUrl: null,
  assetName: null,
  assetSize: null,
  unverified: false,
  installMode: null,

  dismiss() {
    const version = get().version
    set({ dismissedVersion: version })
    try {
      if (version) localStorage.setItem(DISMISSED_KEY, version)
      else localStorage.removeItem(DISMISSED_KEY)
    } catch {
      // per-viewer convenience only
    }
  },
}))

export function applyUpdateAvailable(data: UpdateAvailablePayload) {
  const { status, version } = useUpdateStore.getState()
  // a background re-check must not undo a download that is running or done
  const keepStatus = version === data.version && (status === 'downloading' || status === 'downloaded')
  useUpdateStore.setState({
    version: data.version,
    releaseUrl: data.releaseUrl,
    assetName: data.assetName ?? null,
    assetSize: data.assetSize ?? null,
    unverified: data.unverified === true,
    installMode: data.installMode,
    ...(keepStatus ? {} : { status: 'available', progress: 0, error: null }),
  })
}

export function applyUpdateDownloaded(data: UpdateDownloadedPayload) {
  useUpdateStore.setState({
    status: 'downloaded',
    version: data.version,
    installMode: data.installMode,
    progress: 100,
    error: null,
  })
}

export function openReleasePage() {
  void platform.openLink(useUpdateStore.getState().releaseUrl ?? REBOX_RELEASES_URL)
}

export function downloadUpdate() {
  if (!useUpdateStore.getState().assetName || !platform.downloadUpdate) {
    openReleasePage()
    return
  }
  useUpdateStore.setState({ status: 'downloading', progress: 0, error: null })
  platform
    .downloadUpdate()
    .then((result) => {
      if (!result.started) void syncUpdaterState()
    })
    .catch(() => {
      useUpdateStore.setState({ status: 'error', error: t('Update failed'), progress: 0 })
    })
}

export function installUpdate() {
  platform.installUpdate().catch(() => {
    useUpdateStore.setState({ status: 'error', error: t('Update failed') })
  })
}

export function showUpdateInFolder() {
  void platform.showUpdateInFolder?.()
}

/** Picks up what the main process already knows (a check that finished before this window loaded). */
async function syncUpdaterState() {
  try {
    const state = await platform.getUpdaterState?.()
    if (!state) return
    if (state.available) applyUpdateAvailable(state.available)
    if (state.downloading) useUpdateStore.setState({ status: 'downloading' })
    if (state.downloaded) applyUpdateDownloaded(state.downloaded)
  } catch {
    // older main process without the handler
  }
}

let initialized = false

/**
 * Initialize update event listeners (desktop only).
 * Idempotent — safe to call multiple times (e.g., during hot reload).
 */
export function initUpdateListeners() {
  if (initialized) return
  initialized = true

  if (platform.onUpdaterChecking) {
    platform.onUpdaterChecking(() => {
      useUpdateStore.setState({ status: 'checking', error: null })
    })
  }

  if (platform.onUpdaterAvailable) {
    platform.onUpdaterAvailable(applyUpdateAvailable)
  }

  if (platform.onUpdaterNotAvailable) {
    platform.onUpdaterNotAvailable(() => {
      const { status } = useUpdateStore.getState()
      if (status === 'checking') {
        useUpdateStore.setState({ status: 'up-to-date' })
        setTimeout(() => {
          if (useUpdateStore.getState().status === 'up-to-date') {
            useUpdateStore.setState({ status: 'idle' })
          }
        }, 3_000)
      } else if (status !== 'idle') {
        useUpdateStore.setState({ status: 'idle' })
      }
    })
  }

  if (platform.onUpdaterProgress) {
    platform.onUpdaterProgress((data) => {
      const { progress, status } = useUpdateStore.getState()
      if (status === 'downloading' && progress === data.percent) return
      useUpdateStore.setState({ status: 'downloading', progress: data.percent })
    })
  }

  if (platform.onUpdaterDownloaded) {
    platform.onUpdaterDownloaded(applyUpdateDownloaded)
  }

  if (platform.onUpdaterError) {
    platform.onUpdaterError((data) => {
      useUpdateStore.setState({ status: 'error', error: data.message, progress: 0 })
    })
  }

  void syncUpdaterState()
}
