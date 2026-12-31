import { KNOWLEDGE_BASE_MAX_FILE_SIZE } from '@shared/knowledge-base'
import type { FileMeta } from '@shared/types'
import platform from '@/platform'

/** What can be put into a knowledge base, for the page of the bases and for a new base made next to the input */

const DOCUMENTS: [string, string][] = [
  ['.pdf', 'application/pdf'],
  ['.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['.txt', 'text/plain'],
  ['.md', 'text/markdown'],
  ['.rtf', 'application/rtf'],
  ['.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ['.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['.csv', 'text/csv'],
  ['.epub', 'application/epub+zip'],
]
/** the older formats, which the local parser cannot read */
const OLD_DOCUMENTS: [string, string][] = [
  ['.doc', 'application/msword'],
  ['.ppt', 'application/vnd.ms-powerpoint'],
  ['.xls', 'application/vnd.ms-excel'],
]
const IMAGES: [string, string][] = [
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.bmp', 'image/bmp'],
]

/** `accept` is for a file input: the MIME types are there too, for Windows */
export function knowledgeBaseFileTypes(parser: string, hasVisionModel: boolean): { accept: string; display: string[] } {
  const types = [...DOCUMENTS, ...(parser === 'local' ? [] : OLD_DOCUMENTS), ...(hasVisionModel ? IMAGES : [])]
  return {
    accept: [...types.map(([ext]) => ext), ...new Set(types.map(([, mime]) => mime))].join(','),
    display: types.map(([ext]) => ext),
  }
}

/** Windows often gives no MIME type: then it is told by the extension, and text is the guess for the rest */
export function mimeTypeOf(name: string, type: string): string {
  if (type) return type
  const lower = name.toLowerCase()
  if (lower.endsWith('.markdown')) return 'text/markdown'
  return [...DOCUMENTS, ...OLD_DOCUMENTS, ...IMAGES].find(([ext]) => lower.endsWith(ext))?.[1] ?? 'text/plain'
}

export function knowledgeBaseFile(file: File): FileMeta {
  return {
    name: file.name,
    path: platform.getLocalFilePath(file),
    type: mimeTypeOf(file.name, file.type),
    size: file.size,
  }
}

/** Makes a base and puts the files in it; they are read and indexed in the background. Files that failed are named. */
export async function createBaseFromFiles(input: {
  name: string
  embeddingModel: string
  files: File[]
}): Promise<{ id: number; name: string; failed: string[] }> {
  const controller = platform.getKnowledgeBaseController()
  const { id, name } = await controller.create({
    name: input.name,
    embeddingModel: input.embeddingModel,
    rerankModel: '',
    documentParser: { type: 'local' },
    providerMode: 'custom',
  })
  const failed: string[] = []
  for (const file of input.files) {
    if (file.size > KNOWLEDGE_BASE_MAX_FILE_SIZE) {
      failed.push(file.name)
      continue
    }
    try {
      await controller.uploadFile(id, knowledgeBaseFile(file))
    } catch (err) {
      console.error(`could not add ${file.name} to a new knowledge base`, err)
      failed.push(file.name)
    }
  }
  return { id, name, failed }
}
