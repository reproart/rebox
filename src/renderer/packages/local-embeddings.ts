import type { LocalEmbeddingsStatus } from '@shared/local-embeddings'
import platform from '@/platform'

type Ipc = { invoke: (channel: string, ...args: unknown[]) => Promise<any> }

function ipc(): Ipc | null {
  if (platform.type !== 'desktop') return null
  return (platform as unknown as { ipc?: Ipc }).ipc ?? null
}

/** The offline model lives in the main process (desktop only). */
export function isLocalEmbeddingsSupported(): boolean {
  return ipc() !== null
}

export async function getLocalEmbeddingsStatus(): Promise<LocalEmbeddingsStatus | null> {
  return (await ipc()?.invoke('local-embeddings:status')) ?? null
}

export async function isLocalEmbeddingInstalled(): Promise<boolean> {
  const status = await getLocalEmbeddingsStatus().catch(() => null)
  return status?.state === 'installed'
}

export async function startLocalEmbeddingsDownload(): Promise<LocalEmbeddingsStatus | null> {
  return (await ipc()?.invoke('local-embeddings:download')) ?? null
}

export async function cancelLocalEmbeddingsDownload(): Promise<LocalEmbeddingsStatus | null> {
  return (await ipc()?.invoke('local-embeddings:cancel')) ?? null
}

export async function chooseLocalEmbeddingsFolder(): Promise<
  { canceled: true } | { canceled: false; dir: string; ok: boolean; error?: string } | null
> {
  return (await ipc()?.invoke('local-embeddings:choose-folder')) ?? null
}
