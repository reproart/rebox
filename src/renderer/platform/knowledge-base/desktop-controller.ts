import type { ElectronIPC } from '@shared/electron-types'
import type { FileMeta, KnowledgeBaseProviderMode } from '@shared/types'
import type { DocumentParserConfig } from '@shared/types/settings'
import type { KnowledgeBaseController } from './interface'

class DesktopKnowledgeBaseController implements KnowledgeBaseController {
  constructor(private ipc: ElectronIPC) {}

  async list() {
    const knowledgeBases = await this.ipc.invoke('kb:list')
    return knowledgeBases
  }

  async create(createParams: {
    name: string
    embeddingModel: string
    rerankModel: string
    visionModel?: string
    documentParser?: DocumentParserConfig
    providerMode?: KnowledgeBaseProviderMode
  }) {
    const made = await this.ipc.invoke('kb:create', createParams)
    // the database gives the id as a BigInt; the list of the bases has numbers
    return { id: Number(made.id), name: String(made.name) }
  }

  async delete(id: number) {
    await this.ipc.invoke('kb:delete', id)
  }

  async listFiles(kbId: number) {
    const files = await this.ipc.invoke('kb:file:list', kbId)
    return files
  }

  async countFiles(kbId: number) {
    return await this.ipc.invoke('kb:file:count', kbId)
  }

  async listFilesPaginated(kbId: number, offset = 0, limit = 20) {
    return await this.ipc.invoke('kb:file:list-paginated', kbId, offset, limit)
  }

  async uploadFile(kbId: number, file: FileMeta) {
    return await this.ipc.invoke('kb:file:upload', kbId, file)
  }

  async sourceList(kbId: number) {
    return await this.ipc.invoke('kb:source:list', kbId)
  }

  async sourcePick(kbId: number) {
    return await this.ipc.invoke('kb:source:pick', kbId)
  }

  async sourceAdd(kbId: number, token: string) {
    return await this.ipc.invoke('kb:source:add', kbId, token)
  }

  async sourceSync(sourceId: number, opts?: { confirmRemovals?: boolean }) {
    return await this.ipc.invoke('kb:source:sync', sourceId, opts)
  }

  async sourceRemove(sourceId: number, deleteFiles: boolean) {
    return await this.ipc.invoke('kb:source:remove', sourceId, deleteFiles)
  }

  async sourceWatchRefresh(enabled: boolean) {
    return await this.ipc.invoke('kb:source:watch-refresh', enabled)
  }

  async sourceSyncStale(kbId: number) {
    return await this.ipc.invoke('kb:source:sync-stale', kbId)
  }

  async sourceRestoreExcluded(sourceId: number) {
    return await this.ipc.invoke('kb:source:restore-excluded', sourceId)
  }

  async deleteFile(fileId: number) {
    return await this.ipc.invoke('kb:file:delete', fileId)
  }

  async retryFile(fileId: number, useRemoteParsing = false) {
    return await this.ipc.invoke('kb:file:retry', fileId, useRemoteParsing)
  }

  async pauseFile(fileId: number) {
    return await this.ipc.invoke('kb:file:pause', fileId)
  }

  async resumeFile(fileId: number) {
    return await this.ipc.invoke('kb:file:resume', fileId)
  }

  async search(kbId: number, query: string) {
    const results = await this.ipc.invoke('kb:search', kbId, query)
    return results
  }

  async update(updateParams: { id: number; name?: string; rerankModel?: string; visionModel?: string }) {
    await this.ipc.invoke('kb:update', updateParams)
  }

  async getFilesMeta(kbId: number, fileIds: number[]) {
    return this.ipc.invoke('kb:file:get-metas', kbId, fileIds)
  }

  async readFileChunks(kbId: number, chunks: { fileId: number; chunkIndex: number }[]) {
    return this.ipc.invoke('kb:file:read-chunks', kbId, chunks)
  }

  async getFileOutline(kbId: number, fileId: number) {
    return this.ipc.invoke('kb:file:outline', kbId, fileId)
  }

  async readPassage(fileId: number, chunks: number[]) {
    return this.ipc.invoke('kb:file:passage', fileId, chunks)
  }

  async openFile(fileId: number) {
    return this.ipc.invoke('kb:file:open', fileId)
  }

  async readSection(kbId: number, fileId: number, section: string) {
    return this.ipc.invoke('kb:file:read-section', kbId, fileId, section)
  }

  async testMineruConnection(apiToken: string): Promise<{ success: boolean; error?: string }> {
    return this.ipc.invoke('parser:test-mineru', apiToken)
  }
}

export default DesktopKnowledgeBaseController
