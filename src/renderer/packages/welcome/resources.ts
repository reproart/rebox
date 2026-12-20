import { LOCAL_EMBEDDING_DOWNLOAD_MB } from '@shared/local-embeddings'
import { KIWIX_DOWNLOAD_MB } from '@shared/zim'
import { voiceDownloadBytes } from '@shared/voice'
import {
  cancelLocalEmbeddingsDownload,
  getLocalEmbeddingsStatus,
  startLocalEmbeddingsDownload,
} from '../local-embeddings'
import { voiceApi, voiceAvailable } from '../voice/api'
import { cancelKiwixDownload, downloadKiwix, getZimStatus, isZimSupported } from '../zim'

/** What the welcome setup can download for the user: the offline resources that are not in the installer */

export type ResourceId = 'voice' | 'embeddings' | 'kiwix'

export interface ResourceInfo {
  id: ResourceId
  /** download size, megabytes */
  mb: number
}

export const RESOURCES: ResourceInfo[] = [
  { id: 'voice', mb: Math.round(voiceDownloadBytes('base') / 1_000_000) },
  { id: 'embeddings', mb: LOCAL_EMBEDDING_DOWNLOAD_MB },
  { id: 'kiwix', mb: KIWIX_DOWNLOAD_MB },
]

export interface ResourceState {
  id: ResourceId
  /** `converting`: the model of the offline search is downloaded and is being made ready (it is not installed yet) */
  state: 'not-installed' | 'downloading' | 'converting' | 'installed' | 'error' | 'unsupported'
  received?: number
  total?: number
  error?: string
}

export async function readResourceState(id: ResourceId): Promise<ResourceState> {
  try {
    if (id === 'voice') {
      if (!voiceAvailable()) return { id, state: 'unsupported' }
      const s = await voiceApi.status('base')
      return { id, state: s.state, received: s.received, total: s.total, error: s.error }
    }
    if (id === 'embeddings') {
      const s = await getLocalEmbeddingsStatus()
      return s
        ? { id, state: s.state as ResourceState['state'], received: s.received, total: s.total, error: s.error }
        : { id, state: 'unsupported' }
    }
    if (!isZimSupported()) return { id, state: 'unsupported' }
    const z = await getZimStatus([])
    if (!z || !z.kiwix.supported) return { id, state: 'unsupported' }
    return { id, state: z.kiwix.state, received: z.kiwix.received, total: z.kiwix.total, error: z.kiwix.error }
  } catch (err) {
    return { id, state: 'error', error: err instanceof Error ? err.message : String(err) }
  }
}

/** Something is being downloaded or made ready: the page keeps looking until it is done */
export const isBusy = (r: Pick<ResourceState, 'state'>) => r.state === 'downloading' || r.state === 'converting'

/** What was chosen and is still to be downloaded: not installed, not on its way, and possible here */
export function pendingResources(
  states: ResourceState[],
  wanted: Record<ResourceId, boolean>
): (ResourceInfo & { state: ResourceState['state'] })[] {
  return RESOURCES.flatMap((r) => {
    const s = states.find((x) => x.id === r.id)
    if (!wanted[r.id] || !s || s.state === 'installed' || s.state === 'unsupported' || isBusy(s)) return []
    return [{ ...r, state: s.state }]
  })
}

export async function readResourceStates(): Promise<ResourceState[]> {
  return Promise.all(RESOURCES.map((r) => readResourceState(r.id)))
}

/** Starts the download (it goes on in the main process, also after the setup is closed) */
export async function startResource(id: ResourceId): Promise<void> {
  if (id === 'voice') await voiceApi.download('base')
  else if (id === 'embeddings') await startLocalEmbeddingsDownload()
  else await downloadKiwix()
}

export async function cancelResource(id: ResourceId): Promise<void> {
  if (id === 'voice') await voiceApi.cancelDownload()
  else if (id === 'embeddings') await cancelLocalEmbeddingsDownload()
  else await cancelKiwixDownload()
}
