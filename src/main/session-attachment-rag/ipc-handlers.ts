import type { SessionAttachmentQueryPlan } from '@shared/types'
import { embedMany } from 'ai'
import { ipcMain } from 'electron'
import { isSessionAttachmentRagSupportedFilePath } from '../../shared/file-extensions'
import { rerank } from '../../shared/models/rerank'
import { SESSION_ATTACHMENT_RAG_LOG_PREFIX } from '../../shared/session-attachment-rag/logging'
import { sentry } from '../adapters/sentry'
import {
  type Bm25Index,
  buildBm25,
  CANDIDATE_FACTOR,
  DEFAULT_COSINE_THRESHOLD,
  fuseRankings,
  gateHybrid,
} from '../knowledge-base/hybrid-search'
import { isLocalEmbeddingInstalled } from '../local-embeddings'
import { getLogger } from '../util'
import { nearestVectors } from '../vector-table'
import {
  cleanupOrphanAttachments,
  clearAllSessionAttachments,
  createSessionAttachment,
  deleteMessageAttachments,
  deleteSessionAttachments,
  deleteSingleAttachment,
  getSessionAttachmentDebugSnapshot,
  getVectorStore,
  listSessionAttachmentsByIds,
  parseSQLiteTimestamp,
  purgeCanceledSessionAttachments,
  readSessionAttachmentParents,
  rebindSessionAttachment,
  retrySessionAttachment,
} from './db'
import { getSessionAttachmentEmbeddingProvider, getSessionAttachmentRerankProvider } from './model-providers'

// ---------- hybrid search over attachment chunks (vector + BM25, see knowledge-base/hybrid-search.ts) ----------

interface AttachmentChunkRow {
  id: string
  score: number
  metadata: Record<string, unknown>
}

const attachmentCorpusCache = new Map<number, { key: string; rows: AttachmentChunkRow[] }>()

/** All chunks of one attachment's index; cached until the table changes. */
async function loadAttachmentChunks(attachmentId: number): Promise<AttachmentChunkRow[]> {
  const turso = (getVectorStore() as any).turso
  const indexName = `sa_${attachmentId}`
  const stamp = await turso.execute(`SELECT count(*) AS n, max(rowid) AS m FROM ${indexName}`)
  const key = `${stamp.rows[0]?.n}:${stamp.rows[0]?.m}`
  const cached = attachmentCorpusCache.get(attachmentId)
  if (cached && cached.key === key) return cached.rows
  const rs = await turso.execute(`SELECT vector_id, metadata FROM ${indexName} ORDER BY rowid`)
  const rows = rs.rows.map((r: any) => ({
    id: String(r.vector_id),
    score: 0,
    metadata: JSON.parse(String(r.metadata)),
  }))
  attachmentCorpusCache.set(attachmentId, { key, rows })
  return rows
}

const bm25Cache = new Map<string, Bm25Index>()

function bm25For(key: string, rows: AttachmentChunkRow[]): Bm25Index {
  const cached = bm25Cache.get(key)
  if (cached) return cached
  const index = buildBm25(
    rows.map((r) => `${r.metadata.sectionPath ?? ''}\n${r.metadata.rawText ?? r.metadata.text ?? ''}`)
  )
  bm25Cache.clear() // one combination of attachments is searched at a time
  bm25Cache.set(key, index)
  return index
}

const log = getLogger('session-attachment-rag:ipc-handlers')
const QUERY_RECALL_TOP_K = 20
const QUERY_RETURN_TOP_K = 8
const QUERY_RETURN_TOP_K_MAX = 12

function toTimestamp(value?: string) {
  return value ? parseSQLiteTimestamp(value) : undefined
}

function dedupeByParent<T extends { parentId: number }>(results: T[]) {
  const deduped = new Map<number, T>()
  for (const result of results) {
    if (!deduped.has(result.parentId)) {
      deduped.set(result.parentId, result)
    }
  }
  return [...deduped.values()]
}

/**
 * Format a user query for logs without leaking the full text. The main process log file
 * sits in a user-readable location on disk, so query content (which can include private
 * questions about uploaded documents) should not be persisted verbatim.
 */
function summarizeQuery(query: string): string {
  const trimmed = query.trim()
  const length = trimmed.length
  const previewLength = 16
  const preview = trimmed.slice(0, previewLength).replace(/\s+/g, ' ')
  const ellipsis = length > previewLength ? '...' : ''
  return `len=${length}, prefix="${preview}${ellipsis}"`
}

function normalizeQueryPlan(plan?: SessionAttachmentQueryPlan) {
  const recallTopK = Math.max(1, Math.min(plan?.recallTopK ?? QUERY_RECALL_TOP_K, QUERY_RECALL_TOP_K))
  const finalTopK = Math.max(1, Math.min(plan?.finalTopK ?? QUERY_RETURN_TOP_K, QUERY_RETURN_TOP_K_MAX))
  const rerankPlan = plan?.rerank?.enabled ? { enabled: true, model: plan.rerank.model } : { enabled: false as const }
  return { recallTopK, finalTopK, rerank: rerankPlan }
}

export function registerSessionAttachmentRagHandlers() {
  ipcMain.handle('session-attachment-rag:create', async (_event, params) => {
    if (!isSessionAttachmentRagSupportedFilePath(params.filename)) {
      throw new Error('session_attachment_rag_unsupported_file_type')
    }

    log.debug(
      `${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Create attachment task: session=${params.sessionId}, message=${params.messageId}, file="${params.filename}", parser=${params.parserType ?? 'unknown'}`
    )
    const id = await createSessionAttachment(params)
    const attachment = (await listSessionAttachmentsByIds([id]))[0]
    log.debug(
      `${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Attachment task created: attachmentId=${id}, status=${attachment?.status}`
    )
    return {
      ...attachment,
      availability: 'allowed' as const,
      indexStatus: attachment?.status,
      chunkCount: attachment?.chunkCount ?? 0,
      createdAt: toTimestamp(attachment?.createdAt),
      processingStartedAt: toTimestamp(attachment?.processingStartedAt),
      completedAt: toTimestamp(attachment?.completedAt),
    }
  })

  ipcMain.handle('session-attachment-rag:get-attachments', async (_event, ids: number[]) => {
    const attachments = (await listSessionAttachmentsByIds(ids ?? [])).filter(
      (attachment) => attachment.status !== 'canceled'
    )
    if (attachments.length > 0) {
      log.debug(
        `${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Get attachments: ids=${ids.join(',')}, statuses=${attachments
          .map((attachment) => `${attachment.id}:${attachment.status}`)
          .join(',')}`
      )
    }
    return attachments.map((attachment) => ({
      ...attachment,
      availability: 'allowed' as const,
      indexStatus: attachment.status,
      chunkCount: attachment.chunkCount ?? 0,
      createdAt: toTimestamp(attachment.createdAt),
      processingStartedAt: toTimestamp(attachment.processingStartedAt),
      completedAt: toTimestamp(attachment.completedAt),
    }))
  })

  ipcMain.handle('session-attachment-rag:delete-message-attachments', async (_event, messageId: string) => {
    log.info(`${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Delete message attachments: message=${messageId}`)
    return deleteMessageAttachments(messageId)
  })

  ipcMain.handle('session-attachment-rag:delete-session-attachments', async (_event, sessionId: string) => {
    log.info(`${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Delete session attachments: session=${sessionId}`)
    return deleteSessionAttachments(sessionId)
  })

  ipcMain.handle(
    'session-attachment-rag:cleanup-orphans',
    async (_event, params: { sessionIds: string[]; messageIds: string[] }) => {
      log.debug(
        `${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Cleanup orphan attachments: sessions=${params.sessionIds.length}, messages=${params.messageIds.length}`
      )
      return cleanupOrphanAttachments(params.sessionIds ?? [], params.messageIds ?? [])
    }
  )

  ipcMain.handle('session-attachment-rag:retry', async (_event, attachmentId: number) => {
    log.info(`${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Retry attachment: attachmentId=${attachmentId}`)
    await retrySessionAttachment(attachmentId)
  })

  ipcMain.handle(
    'session-attachment-rag:rebind',
    async (_event, params: { attachmentId: number; sessionId: string; messageId: string }) => {
      log.debug(
        `${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Rebind attachment: attachmentId=${params.attachmentId}, session=${params.sessionId}, message=${params.messageId}`
      )
      await rebindSessionAttachment(params.attachmentId, params.sessionId, params.messageId)
    }
  )

  ipcMain.handle('session-attachment-rag:delete-attachment', async (_event, attachmentId: number) => {
    log.info(`${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Delete attachment: attachmentId=${attachmentId}`)
    await deleteSingleAttachment(attachmentId)
  })

  ipcMain.handle('session-attachment-rag:get-debug-snapshot', async () => {
    log.debug(`${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Get debug snapshot`)
    const snapshot = await getSessionAttachmentDebugSnapshot()
    return {
      ...snapshot,
      recentAttachments: snapshot.recentAttachments.map((attachment) => ({
        ...attachment,
        createdAt: toTimestamp(attachment.createdAt),
        processingStartedAt: toTimestamp(attachment.processingStartedAt),
        completedAt: toTimestamp(attachment.completedAt),
      })),
    }
  })

  ipcMain.handle('session-attachment-rag:clear-all', async () => {
    log.info(`${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Clear all session attachment rag data`)
    return clearAllSessionAttachments()
  })

  ipcMain.handle(
    'session-attachment-rag:run-maintenance',
    async (_event, params: { sessionIds: string[]; messageIds: string[] }) => {
      log.debug(
        `${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Run maintenance: sessions=${params.sessionIds.length}, messages=${params.messageIds.length}`
      )
      const canceledPurgedCount = await purgeCanceledSessionAttachments(50)
      const orphanDeletedIds = await cleanupOrphanAttachments(params.sessionIds ?? [], params.messageIds ?? [])
      return {
        interruptedFailedCount: 0,
        canceledPurgedCount,
        orphanDeletedIds,
      }
    }
  )

  ipcMain.handle(
    'session-attachment-rag:query',
    async (_event, params: { attachmentIds: number[]; query: string; plan?: SessionAttachmentQueryPlan }) => {
      const attachmentIds = [...new Set((params.attachmentIds ?? []).filter((id) => Number.isFinite(id)))]
      if (!params.query?.trim() || attachmentIds.length === 0) {
        return []
      }
      log.debug(
        `${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Query attachments: attachmentIds=${attachmentIds.join(',')}, query=${summarizeQuery(params.query)}, plan=${JSON.stringify(
          params.plan ?? {}
        )}`
      )

      const attachments = await listSessionAttachmentsByIds(attachmentIds)
      const readyAttachments = attachments.filter((attachment) => attachment.status === 'ready')
      if (readyAttachments.length === 0) {
        return []
      }

      const embeddingModel = await getSessionAttachmentEmbeddingProvider()
      const embedding = await embedMany({
        model: embeddingModel,
        values: [params.query],
        maxRetries: 0,
      })

      // biome-ignore lint/suspicious/noExplicitAny: access internal property
      const vectorDb = (getVectorStore() as any).turso
      const queryVector = embedding.embeddings[0]
      const plan = normalizeQueryPlan(params.plan)
      log.debug(
        `${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Query normalized plan: recallTopK=${plan.recallTopK}, finalTopK=${plan.finalTopK}, rerank=${plan.rerank.enabled ? plan.rerank.model || 'enabled' : 'disabled'}`
      )
      const results = await Promise.all(
        readyAttachments.map(async (attachment) => {
          try {
            const hits = await nearestVectors(vectorDb, `sa_${attachment.id}`, queryVector, plan.recallTopK)
            return hits.filter((hit) => !!hit.metadata)
          } catch (error) {
            log.warn(`${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Failed to query attachment ${attachment.id}:`, error)
            return []
          }
        })
      )

      // Hybrid: fuse the vector hits with BM25 over all chunks of these attachments, then gate
      // (cosine gate only for the built-in local model, whose scale it is calibrated for).
      let flatResults = results.flat().sort((a, b) => b.score - a.score)
      try {
        const corpus: AttachmentChunkRow[] = []
        const position = new Map<string, number>()
        const keyParts: string[] = []
        for (const attachment of readyAttachments) {
          const rows = await loadAttachmentChunks(attachment.id)
          keyParts.push(`${attachment.id}:${attachmentCorpusCache.get(attachment.id)?.key}`)
          for (const row of rows) {
            position.set(`${attachment.id}:${row.id}`, corpus.length)
            corpus.push(row)
          }
        }
        const bm25 = bm25For(keyParts.join('|'), corpus)
        const vectorHits = results.flatMap((hits, i) =>
          hits
            .map((hit) => ({ doc: position.get(`${readyAttachments[i].id}:${hit.id}`) ?? -1, cosine: hit.score }))
            .filter((h) => h.doc >= 0)
        )
        vectorHits.sort((a, b) => b.cosine - a.cosine)
        const threshold = (await isLocalEmbeddingInstalled()) ? DEFAULT_COSINE_THRESHOLD : null
        const fused = fuseRankings(bm25, params.query, vectorHits).slice(0, plan.recallTopK * CANDIDATE_FACTOR)
        const { kept, best } = gateHybrid(fused, threshold, plan.recallTopK)
        flatResults = kept.map((k) => ({ ...corpus[k.doc], score: k.relevance ?? 0 }))
        log.debug(
          `${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Hybrid search: chunks=${corpus.length}, candidates=${fused.length}, kept=${kept.length}, bestCosine=${best.toFixed(3)}`
        )
      } catch (error) {
        log.warn(`${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Hybrid search failed, using vector results`, error)
      }
      let rankedResults = flatResults

      if (plan.rerank.enabled && plan.rerank.model && flatResults.length > 0) {
        try {
          const rerankProvider = await getSessionAttachmentRerankProvider(plan.rerank.model)
          if (rerankProvider) {
            log.debug(
              `${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Reranking query results with model=${plan.rerank.model}, candidates=${flatResults.length}`
            )
            const rerankedResults = await rerank(flatResults, params.query, rerankProvider, {
              topK: plan.recallTopK,
            })
            rankedResults = rerankedResults.map((item) => ({
              ...item.result,
              score: item.score,
            }))
          }
        } catch (error) {
          log.error(`${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Failed to rerank session attachment query`, error)
          sentry.withScope((scope) => {
            scope.setTag('component', 'session-attachment-rag')
            scope.setTag('operation', 'rerank_query')
            scope.setExtra('querySummary', summarizeQuery(params.query))
            scope.setExtra('rerankModel', plan.rerank.model)
            sentry.captureException(error)
          })
        }
      }

      const finalResults = dedupeByParent(
        rankedResults.map((hit) => ({
          attachmentId: Number(hit.metadata!.attachmentId),
          parentId: Number(hit.metadata!.parentId),
          filename: String(hit.metadata!.filename),
          sectionPath: hit.metadata!.sectionPath ? String(hit.metadata!.sectionPath) : undefined,
          chunkOrder: Number(hit.metadata!.chunkOrder),
          text: String(hit.metadata!.rawText ?? hit.metadata!.text),
          score: hit.score,
        }))
      ).slice(0, plan.finalTopK)

      log.debug(
        `${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Query completed: readyAttachments=${readyAttachments.length}, rawHits=${flatResults.length}, finalResults=${finalResults.length}`
      )

      return finalResults
    }
  )

  ipcMain.handle(
    'session-attachment-rag:read-parents',
    async (_event, params: { parentIds: number[]; attachmentIds: number[] } | number[]) => {
      // Backward-compat: legacy callers passed a bare number[] of parentIds and got no
      // session isolation. New callers pass { parentIds, attachmentIds } so we can scope
      // the query to attachments the caller is authorized to see.
      const rawParentIds = Array.isArray(params) ? params : (params?.parentIds ?? [])
      const rawAttachmentIds = Array.isArray(params) ? [] : (params?.attachmentIds ?? [])
      const ids = [...new Set(rawParentIds.filter((id) => Number.isFinite(id)))]
      const allowedAttachmentIds = [...new Set(rawAttachmentIds.filter((id) => Number.isFinite(id)))]
      log.debug(
        `${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] Read parent blocks: parentIds=${ids.join(',')}, allowedAttachmentIds=${allowedAttachmentIds.join(',')}`
      )
      if (allowedAttachmentIds.length === 0) {
        log.warn(
          `${SESSION_ATTACHMENT_RAG_LOG_PREFIX} [IPC] read-parents called without attachmentIds; returning empty result to enforce session isolation`
        )
        return []
      }
      const rows = await readSessionAttachmentParents(ids, allowedAttachmentIds)
      return rows.map((row) => ({
        id: Number(row.id),
        attachmentId: Number(row.attachment_id),
        filename: String(row.filename),
        sectionPath: row.section_path ? String(row.section_path) : undefined,
        docType: row.doc_type ? String(row.doc_type) : undefined,
        pageStart: row.page_start ? Number(row.page_start) : undefined,
        pageEnd: row.page_end ? Number(row.page_end) : undefined,
        parentOrder: Number(row.parent_order),
        text: String(row.text),
        tokenEstimate: Number(row.token_estimate ?? 0),
        charCount: Number(row.char_count ?? 0),
      }))
    }
  )
}
