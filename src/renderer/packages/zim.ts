import type { ZimStatus } from '@shared/zim'
import platform from '@/platform'

type Ipc = { invoke: (channel: string, ...args: unknown[]) => Promise<any> }

function ipc(): Ipc | null {
  if (platform.type !== 'desktop') return null
  return (platform as unknown as { ipc?: Ipc }).ipc ?? null
}

/** ZIM libraries run through kiwix-serve in the main process (desktop only) */
export function isZimSupported(): boolean {
  return ipc() !== null
}

export async function getZimStatus(files: string[]): Promise<ZimStatus | null> {
  return (await ipc()?.invoke('zim:status', files)) ?? null
}

export async function downloadKiwix(): Promise<void> {
  await ipc()?.invoke('zim:download')
}

export async function cancelKiwixDownload(): Promise<void> {
  await ipc()?.invoke('zim:cancel')
}

export async function chooseZimFiles(): Promise<string[]> {
  return (await ipc()?.invoke('zim:choose-files')) ?? []
}

export async function searchZim(files: string[], books: string[], query: string) {
  const res = (await ipc()?.invoke('zim:search', { files, books, query })) as
    | { results: { book: string; bookTitle: string; title: string; path: string; snippet: string }[] }
    | { error: string }
    | undefined
  if (!res) throw new Error('ZIM libraries are only available in the desktop app')
  return res
}

export async function readZim(
  files: string[],
  input: { book: string; path: string; query?: string; section?: string }
) {
  const res = (await ipc()?.invoke('zim:read', { files, ...input })) as { text: string } | { error: string } | undefined
  if (!res) throw new Error('ZIM libraries are only available in the desktop app')
  return res
}
