import type { KbPassage, KbSourceInfo, KbSourcePick, KbSyncSummary } from '@shared/knowledge-base'
import type {
  FileMeta,
  KnowledgeBase,
  KnowledgeBaseFile,
  KnowledgeBaseProviderMode,
  KnowledgeBaseSearchResult,
} from '@shared/types'
import type { DocumentParserConfig } from '@shared/types/settings'

export interface KnowledgeBaseController {
  list(): Promise<KnowledgeBase[]>
  create(createParams: {
    name: string
    embeddingModel: string
    rerankModel: string
    visionModel?: string
    documentParser?: DocumentParserConfig
    providerMode?: KnowledgeBaseProviderMode
  }): Promise<{ id: number; name: string }>
  delete(id: number): Promise<void>
  listFiles(kbId: number): Promise<KnowledgeBaseFile[]>
  countFiles(kbId: number): Promise<number>
  listFilesPaginated(kbId: number, offset?: number, limit?: number): Promise<KnowledgeBaseFile[]>
  uploadFile(kbId: number, file: FileMeta): Promise<void>
  deleteFile(fileId: number): Promise<void>
  retryFile(fileId: number, useRemoteParsing?: boolean): Promise<void>
  pauseFile(fileId: number): Promise<void>
  resumeFile(fileId: number): Promise<void>
  search(kbId: number, query: string): Promise<KnowledgeBaseSearchResult[]>
  update(updateParams: { id: number; name?: string; rerankModel?: string; visionModel?: string }): Promise<void>
  getFilesMeta(
    kbId: number,
    fileIds: number[]
  ): Promise<
    {
      id: number
      kbId: number
      filename: string
      mimeType: string
      fileSize: number
      chunkCount: number
      totalChunks: number
      status: string
      createdAt: number
    }[]
  >
  readFileChunks(
    kbId: number,
    chunks: { fileId: number; chunkIndex: number }[]
  ): Promise<{ fileId: number; filename: string; chunkIndex: number; text: string }[]>
  testMineruConnection(apiToken: string): Promise<{ success: boolean; error?: string }>
  /** Folder sources (desktop only): a folder kept in step with the disk */
  sourceList?(kbId: number): Promise<KbSourceInfo[]>
  sourcePick?(kbId: number): Promise<KbSourcePick>
  sourceAdd?(
    kbId: number,
    token: string
  ): Promise<{ ok: true; sourceId: number; summary: KbSyncSummary } | { ok: false; error: string }>
  sourceSync?(
    sourceId: number,
    opts?: { confirmRemovals?: boolean }
  ): Promise<{ ok: true; summary: KbSyncSummary } | { ok: false; error: string }>
  sourceRemove?(sourceId: number, deleteFiles: boolean): Promise<{ ok: true } | { ok: false; error: string }>
  sourceWatchRefresh?(enabled: boolean): Promise<{ ok: boolean }>
  sourceSyncStale?(kbId: number): Promise<{ ok: true; scanned: number } | { ok: false; error: string }>
  sourceRestoreExcluded?(sourceId: number): Promise<{ ok: true; summary: KbSyncSummary } | { ok: false; error: string }>
  /** Sections of a file in order (desktop only) */
  getFileOutline?(kbId: number, fileId: number): Promise<{ section: string; chunks: number[]; chars: number }[]>
  /** Where a passage stands in its document now; null when the document is not in a base any more (desktop only) */
  readPassage?(fileId: number, chunks: number[]): Promise<KbPassage | null>
  /** Opens the file in its own program; why it could not, else nothing (desktop only) */
  openFile?(fileId: number): Promise<{ error?: string }>
  /** A whole section by heading path (desktop only) */
  readSection?(kbId: number, fileId: number, section: string): Promise<unknown>
}
