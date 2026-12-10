import type { CopilotDetail, ImageSource } from '@shared/types'
import platform from '@/platform'
import storage from '@/storage'
import { buildCopilotFile, copilotFileName, type Dropped } from './copilot-file'

/** A picture of a copilot as a data URL, or undefined when it is not a stored picture or a data URL */
async function imageDataUrl(source: ImageSource | undefined): Promise<string | undefined> {
  if (!source) return undefined
  if (source.type === 'url') return source.url.startsWith('data:image/') ? source.url : undefined
  const blob = await storage.getBlob(source.storageKey).catch(() => null)
  if (!blob) return undefined
  return blob.startsWith('data:image/') ? blob : `data:image/png;base64,${blob}`
}

/** Saves the copilot as a file (the system's save dialog asks where) */
export async function exportCopilotToFile(copilot: CopilotDetail): Promise<void> {
  const [avatar, background] = await Promise.all([imageDataUrl(copilot.avatar), imageDataUrl(copilot.backgroundImage)])
  await platform.exporter.exportTextFile(
    copilotFileName(copilot.name),
    buildCopilotFile(copilot, { avatar, background })
  )
}

/** What was left out of an imported copilot, in words */
export function describeDropped(
  dropped: Dropped[],
  t: (key: string, vars?: Record<string, unknown>) => string
): string[] {
  return dropped.map((d) => {
    switch (d.kind) {
      case 'model':
        return t('Its model ({{name}}) is not among yours: pick one if you want.', { name: d.name })
      case 'webBrowsing':
        return t('It asked to turn web search on: left as in your settings.')
      case 'chatMemory':
        return t('It asked for memory of all your chats: left as in your settings.')
      case 'knowledgeBases':
        return t('Knowledge bases ({{names}}) are not taken from a file: pick yours in the editor if you want.', {
          names: d.names.join(', '),
        })
      case 'zimBooks':
        return t('Offline libraries ({{names}}) are not taken from a file: pick yours in the editor if you want.', {
          names: d.names.join(', '),
        })
      case 'image':
        return d.which === 'avatar'
          ? t('Its icon was not a small picture inside the file: left out.')
          : t('Its background was not a small picture inside the file: left out.')
    }
  })
}
