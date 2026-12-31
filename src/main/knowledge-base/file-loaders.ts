import { setTimeout } from 'node:timers/promises'
import { MDocument } from '@mastra/rag'
import { embedMany } from 'ai'
import {
  KNOWLEDGE_BASE_MAX_PARSED_CONTENT_SIZE,
  KNOWLEDGE_BASE_PARSED_CONTENT_TOO_LARGE_ERROR,
} from '../../shared/knowledge-base'
import { LOCAL_EMBEDDING_MODEL_STRING } from '../../shared/local-embeddings'
import { ChatboxAIAPIError } from '../../shared/models/errors'
import { rerank } from '../../shared/models/rerank'
import type { DocumentParserConfig } from '../../shared/types/settings'
import { sentry } from '../adapters/sentry'
import { getLogger } from '../util'
import { chunkDocument } from './chunker'
import { checkProcessingTimeouts, getDatabase, getVectorStore } from './db'
import {
  type Bm25Index,
  buildBm25,
  CANDIDATE_FACTOR,
  type CorpusChunk,
  DEFAULT_COSINE_THRESHOLD,
  DEFAULT_TOP_K,
  expandToSections,
  fuseRankings,
  gateHybrid,
  outlineOf,
  tokenizeWords,
} from './hybrid-search'
import { getEmbeddingProvider, getRerankProvider } from './model-providers'
import { getEffectiveParserConfig, type ParserFileMeta, parseFileWithRouter } from './parsers'
import { deleteFileVectors, deleteStaged, stageName, swapStaged, type VectorDb } from './vector-swap'

const log = getLogger('knowledge-base:file-loaders')

/**
 * Parse error message to extract user-friendly message
 * Handles JSON error responses from Chatbox AI API
 * Uses i18nKey from ChatboxAIAPIError.codeNameMap for known error codes
 */
function parseErrorMessage(errorMessage: string): string {
  // Try to extract error code from JSON error response
  // Format: "Status Code 500, {"error":{"code":"system_error","detail":"Server error...","status":500,"title":"Server Error"}}"
  try {
    // Find JSON part in the message
    const jsonMatch = errorMessage.match(/\{[\s\S]*\}/)
    if (jsonMatch) {
      const jsonStr = jsonMatch[0]
      const parsed = JSON.parse(jsonStr)
      const errorCode = parsed.error?.code

      // Try to get i18nKey from ChatboxAIAPIError.codeNameMap
      if (errorCode && ChatboxAIAPIError.codeNameMap[errorCode]) {
        return ChatboxAIAPIError.codeNameMap[errorCode].i18nKey
      }

      // Fallback to detail or title
      if (parsed.error?.detail) {
        return parsed.error.detail
      }
      if (parsed.error?.title) {
        return parsed.error.title
      }
    }
  } catch {
    // JSON parsing failed, return original message
  }
  return errorMessage
}

// Parse file to MDocument using the parser router
async function parseFileToDocumentWithRouter(
  filePath: string,
  fileMeta: ParserFileMeta,
  kbId: number,
  parserConfig: DocumentParserConfig
): Promise<{ document: MDocument; parserUsed: string }> {
  log.info(`[FILE] Parsing ${fileMeta.filename} with ${parserConfig.type} parser`)

  const result = await parseFileWithRouter(filePath, fileMeta, parserConfig, kbId)

  log.info(`[FILE] Parse completed for ${fileMeta.filename}, parser used: ${result.parserUsed}`)

  const parsedContentByteLength = Buffer.byteLength(result.content, 'utf8')
  if (parsedContentByteLength > KNOWLEDGE_BASE_MAX_PARSED_CONTENT_SIZE) {
    log.info(
      `[FILE] Parsed content too large: filename=${fileMeta.filename}, bytes=${parsedContentByteLength}, limit=${KNOWLEDGE_BASE_MAX_PARSED_CONTENT_SIZE}`
    )
    throw new Error(KNOWLEDGE_BASE_PARSED_CONTENT_TOO_LARGE_ERROR)
  }

  // Convert content to MDocument based on content type
  const document = MDocument.fromText(result.content)
  return { document, parserUsed: result.parserUsed }
}

/** Files being processed now: pausing or deleting one stops its (possibly long) recognition of scanned pages */
const activeProcessing = new Map<number, AbortController>()

export function abortFileProcessing(fileId: number) {
  activeProcessing.get(fileId)?.abort()
}

// Use mastra to parse, chunk, embed, and store files
export async function processFileWithMastra(
  filePath: string,
  fileMeta: { fileId: number; filename: string; mimeType: string },
  kbId: number,
  parserConfig: DocumentParserConfig
) {
  const startTime = Date.now()
  const abort = new AbortController()
  activeProcessing.set(fileMeta.fileId, abort)
  log.debug(
    `[FILE] Starting file processing: ${fileMeta.filename} (id=${fileMeta.fileId}, parser=${parserConfig.type})`
  )

  try {
    const db = getDatabase()

    // Check current processing status and get processed chunk count
    const fileRecord = await db.execute(
      'SELECT chunk_count, total_chunks, status, reindexing FROM kb_file WHERE id = ?',
      [fileMeta.fileId]
    )
    const currentChunkCount = (fileRecord.rows[0]?.chunk_count as number) || 0
    const currentTotalChunks = (fileRecord.rows[0]?.total_chunks as number) || 0
    // A changed file whose old vectors are still live: the new ones are staged and swapped in at the end (vector-swap.ts)
    const reindexing = Number(fileRecord.rows[0]?.reindexing ?? 0) === 1
    // biome-ignore lint/suspicious/noExplicitAny: the vector store keeps its client in an internal field
    const vectorDb = (getVectorStore() as any).turso as VectorDb
    const finishFile = async () => {
      if (reindexing) {
        const live = await swapStaged(vectorDb, kbId, fileMeta.fileId)
        log.info(
          `[FILE] Re-indexed file swapped in: ${fileMeta.filename} (id=${fileMeta.fileId}), live vectors: ${live}`
        )
      }
      await db.execute({
        sql: 'UPDATE kb_file SET status = ?, processing_started_at = NULL, reindexing = 0 WHERE id = ?',
        args: ['done', fileMeta.fileId],
      })
    }

    // 1. Parse file using the parser router
    const parseResult = await parseFileToDocumentWithRouter(
      filePath,
      { ...fileMeta, signal: abort.signal },
      kbId,
      parserConfig
    )
    const doc = parseResult.document
    const parserUsed = parseResult.parserUsed

    // Update parser_type in database
    await db.execute({
      sql: 'UPDATE kb_file SET parser_type = ? WHERE id = ?',
      args: [parserUsed, fileMeta.fileId],
    })

    // 2. Chunking: small heading-aware chunks that remember their section (see chunker.ts)
    const allChunks = chunkDocument(doc.getText().join('\n\n'), fileMeta.filename)

    if (!allChunks || allChunks.length === 0) {
      // Cloud parsing (MinerU) resulted in 0 chunks - mark as done (truly empty file)
      // Local parsing resulted in 0 chunks - mark as failed so the user can retry
      if (parserConfig.type === 'mineru') {
        // the new content is empty: what the old content left in the index goes
        if (reindexing) await deleteFileVectors(vectorDb, kbId, fileMeta.fileId)
        await db.execute({
          sql: 'UPDATE kb_file SET chunk_count = 0, status = ?, reindexing = 0 WHERE id = ?',
          args: ['done', fileMeta.fileId],
        })
      } else {
        throw new Error('No content extracted from file')
      }
      return
    }

    // Record total chunks if not already recorded
    if (currentTotalChunks === 0 || currentTotalChunks !== allChunks.length) {
      await db.execute({
        sql: 'UPDATE kb_file SET total_chunks = ? WHERE id = ?',
        args: [allChunks.length, fileMeta.fileId],
      })
      log.debug(`[FILE] Recorded total chunks: ${allChunks.length} for file ${fileMeta.fileId}`)
    }

    log.debug(`[FILE] Processing progress: ${currentChunkCount}/${allChunks.length} chunks already processed`)

    // 3. Check if processing is already complete
    if (currentChunkCount >= allChunks.length) {
      log.info(`[FILE] File already fully processed: ${fileMeta.filename} (id=${fileMeta.fileId})`)
      await finishFile()
      return
    }

    // 4. Get remaining chunks to process
    const remainingChunks = allChunks.slice(currentChunkCount)
    log.debug(`[FILE] Processing remaining ${remainingChunks.length} chunks from index ${currentChunkCount}`)

    // 5. If no remaining chunks, processing is complete
    if (remainingChunks.length === 0) {
      log.info(`[FILE] File processing already complete: ${fileMeta.filename} (id=${fileMeta.fileId})`)
      await finishFile()
      return
    }

    // 6. Process remaining chunks in batches
    const embeddingInstance = await getEmbeddingProvider(kbId)
    const vectorStore = getVectorStore()
    // a re-index writes to the staging index and starts it empty
    const indexName = reindexing ? stageName(kbId) : `kb_${kbId}`
    if (reindexing && currentChunkCount === 0) await deleteStaged(vectorDb, kbId, fileMeta.fileId)
    const BATCH_SIZE = 50 // Process chunks in batches of 50

    // Ensure vector index exists by getting dimension from first remaining chunk
    const firstEmbedding = await embedMany({
      model: embeddingInstance,
      values: [remainingChunks[0].embedText],
      // Embeddings are billable; network-error retries could double-charge.
      maxRetries: 0,
    })
    await vectorStore.createIndex({ indexName, dimension: firstEmbedding.embeddings[0].length })

    for (let i = 0; i < remainingChunks.length; i += BATCH_SIZE) {
      // Check if file has been paused before processing each batch
      const statusCheck = await db.execute('SELECT status FROM kb_file WHERE id = ?', [fileMeta.fileId])
      const currentStatus = statusCheck.rows[0]?.status as string
      if (currentStatus === 'paused') {
        log.info(`[FILE] File processing paused by user: ${fileMeta.filename} (id=${fileMeta.fileId})`)
        return
      }

      const batchChunks = remainingChunks.slice(i, i + BATCH_SIZE)
      const batchTexts = batchChunks.map((chunk) => chunk.embedText)

      const batchNumber = Math.floor(i / BATCH_SIZE) + 1
      const totalBatches = Math.ceil(remainingChunks.length / BATCH_SIZE)
      log.debug(`[FILE] Processing batch ${batchNumber}/${totalBatches}, chunks: ${batchTexts.length}`)

      // Generate embeddings for this batch
      const embeddingResult = await embedMany({
        model: embeddingInstance,
        values: batchTexts,
        // Embeddings are billable; network-error retries could double-charge.
        maxRetries: 0,
      })

      if (!embeddingResult.embeddings || embeddingResult.embeddings.length !== batchTexts.length) {
        throw new Error(
          `Embedding batch failed: expected ${batchTexts.length}, got ${embeddingResult.embeddings?.length || 0}`
        )
      }

      // Store vectors for this batch
      log.debug(`[FILE] Storing batch ${batchNumber}/${totalBatches} to vector store`)
      await vectorStore.upsert({
        indexName,
        vectors: embeddingResult.embeddings,
        metadata: batchChunks.map((chunk, chunkIndex: number) => ({
          text: chunk.text,
          section: chunk.section,
          sectionIndex: chunk.sectionIndex,
          fileId: fileMeta.fileId,
          filename: fileMeta.filename,
          mimeType: fileMeta.mimeType,
          chunkIndex: currentChunkCount + i + chunkIndex, // Use absolute chunk index
        })),
      })

      // Update processed chunk count in database
      const newChunkCount = currentChunkCount + i + batchChunks.length
      await db.execute({
        sql: 'UPDATE kb_file SET chunk_count = ? WHERE id = ?',
        args: [newChunkCount, fileMeta.fileId],
      })

      log.debug(`[FILE] Updated chunk count to ${newChunkCount} for file ${fileMeta.fileId}`)

      // Small delay between batches to avoid overwhelming the API
      if (i + BATCH_SIZE < remainingChunks.length) {
        await setTimeout(100) // 100ms delay between batches
      }
    }

    const duration = Date.now() - startTime
    log.info(
      `[FILE] File processed successfully: ${fileMeta.filename} (id=${fileMeta.fileId}), total chunks: ${allChunks.length}, duration: ${duration}ms`
    )
    // Swap the staged vectors in (a re-index) and mark as done
    await finishFile()
  } catch (error: unknown) {
    if (abort.signal.aborted) {
      // paused or deleted by the user while parsing: not a failure, the status was set by whoever stopped it
      log.info(`[FILE] Processing stopped: ${fileMeta.filename} (id=${fileMeta.fileId})`)
      return
    }
    const errMsg =
      error instanceof Error
        ? error.message
        : typeof error === 'object' &&
            error !== null &&
            'message' in error &&
            typeof (error as Record<string, unknown>).message === 'string'
          ? ((error as Record<string, unknown>).message as string)
          : String(error)
    const duration = Date.now() - startTime
    log.error(`[FILE] File processing failed after ${duration}ms: ${fileMeta.filename} (id=${fileMeta.fileId})`, error)

    // Determine the operation type based on error message for better debugging
    let operation = 'file_processing'
    if (errMsg.includes('parse')) {
      operation = 'file_parsing'
    } else if (errMsg.includes('chunk')) {
      operation = 'document_chunking'
    } else if (errMsg.includes('embedding')) {
      operation = 'generate_embeddings'
    } else if (errMsg.includes('store') || errMsg.includes('vector')) {
      operation = 'vector_storage'
    } else if (errMsg.includes('vision') || errMsg.includes('OCR') || errMsg.includes('image')) {
      operation = 'image_ocr_processing'
    }

    // Report processing failures to Sentry with unified context
    sentry.withScope((scope) => {
      scope.setTag('component', 'knowledge-base-file')
      scope.setTag('operation', operation)
      scope.setExtra('fileId', fileMeta.fileId)
      scope.setExtra('filename', fileMeta.filename)
      scope.setExtra('mimeType', fileMeta.mimeType)
      scope.setExtra('kbId', kbId)
      scope.setExtra('duration', duration)
      scope.setExtra('filePath', filePath)
      sentry.captureException(error)
    })

    throw error
  } finally {
    if (activeProcessing.get(fileMeta.fileId) === abort) activeProcessing.delete(fileMeta.fileId)
  }
}

async function processPendingFiles() {
  try {
    // First check for timed out processing files
    await checkProcessingTimeouts()

    const db = getDatabase()
    // Query pending files with their KB's parser config
    const rs = await db.execute(
      `
      SELECT f.*, kb.document_parser as kb_document_parser
      FROM kb_file f
      JOIN knowledge_base kb ON f.kb_id = kb.id
      WHERE f.status = ?
    `,
      ['pending']
    )

    if (rs.rows.length === 0) {
      return
    }

    log.debug(`[FILE] Processing ${rs.rows.length} pending files`)

    for (const file of rs.rows) {
      const useRemoteParsing = Boolean(file.use_remote_parsing)

      // Parse KB parser config
      let kbParserConfig: DocumentParserConfig | undefined
      if (file.kb_document_parser) {
        try {
          kbParserConfig = JSON.parse(file.kb_document_parser as string)
        } catch {
          log.warn(`[FILE] Failed to parse KB document_parser config for file ${file.id}`)
        }
      }

      // Get effective parser config
      // Rebox: "Retry with server parsing" meant Chatbox AI's cloud parser; there is none, so the
      // KB's own parser is used
      const effectiveParserConfig: DocumentParserConfig = getEffectiveParserConfig(kbParserConfig)

      try {
        log.debug(
          `[FILE] Processing file: ${file.filename} (id=${file.id}, parser=${effectiveParserConfig.type}, useRemoteParsing=${useRemoteParsing})`
        )

        // Mark as processing, record the processing start time, save parsing method and parser_type, and clear the use_remote_parsing flag
        // We set parser_type here at the start so that if parsing fails, the error message will correctly show which parser was used
        await db.execute({
          sql: 'UPDATE kb_file SET status = ?, processing_started_at = CURRENT_TIMESTAMP, use_remote_parsing = 0, parsed_remotely = ?, parser_type = ? WHERE id = ?',
          args: ['processing', useRemoteParsing ? 1 : 0, effectiveParserConfig.type, file.id],
        })

        // Use mastra to parse, chunk, embed, and store (supports resuming from chunk_count)
        await processFileWithMastra(
          file.filepath as string,
          { fileId: file.id as number, filename: file.filename as string, mimeType: file.mime_type as string },
          file.kb_id as number,
          effectiveParserConfig
        )
      } catch (err: any) {
        log.error(`[FILE] File processing failed: ${file.filename} (id=${file.id})`, err)
        // Mark as failed - parse error message to extract user-friendly message
        const rawErrorMessage = err instanceof Error ? err.message : String(err)
        const errorMessage = parseErrorMessage(rawErrorMessage)
        await db.execute({
          sql: 'UPDATE kb_file SET status = ?, error = ?, processing_started_at = NULL WHERE id = ?',
          args: ['failed', errorMessage, file.id],
        })

        // Report individual file processing failures
        sentry.withScope((scope) => {
          scope.setTag('component', 'knowledge-base-file')
          scope.setTag('operation', 'individual_file_processing')
          scope.setExtra('fileId', file.id)
          scope.setExtra('filename', file.filename)
          scope.setExtra('kbId', file.kb_id)
          scope.setExtra('parserType', effectiveParserConfig.type)
          sentry.captureException(err)
        })
      }
    }
  } catch (error: unknown) {
    log.error('[FILE] Failed to process pending files:', error)
    sentry.withScope((scope) => {
      scope.setTag('component', 'knowledge-base-file')
      scope.setTag('operation', 'process_pending_files')
      sentry.captureException(error)
    })
  }
}

// Periodic polling
export async function startWorkerLoop() {
  log.info('[FILE] Starting worker loop')

  while (true) {
    try {
      await processPendingFiles()
    } catch (e: unknown) {
      log.error('[FILE] Worker loop error:', e)
      sentry.withScope((scope) => {
        scope.setTag('component', 'knowledge-base-file')
        scope.setTag('operation', 'worker_loop')
        sentry.captureException(e)
      })

      // Wait before retrying to prevent rapid error loops
      await setTimeout(10000) // 10 seconds
    }
    await setTimeout(3000) // Poll every 3 seconds
  }
}

// ---------- hybrid search (vector + BM25, see hybrid-search.ts) ----------

const corpusCache = new Map<number, { key: string; corpus: CorpusChunk[]; ids: Map<string, number>; bm25: Bm25Index }>()

/** All chunks of a knowledge base, in a stable order, with a BM25 index; rebuilt when the table changes. */
export async function loadCorpus(kbId: number) {
  const vectorStore = getVectorStore()
  const turso = (vectorStore as any).turso
  const indexName = `kb_${kbId}`
  const stamp = await turso.execute(`SELECT count(*) AS n, max(rowid) AS m FROM ${indexName}`)
  const key = `${stamp.rows[0]?.n}:${stamp.rows[0]?.m}`
  const cached = corpusCache.get(kbId)
  if (cached && cached.key === key) return cached
  const rows = await turso.execute(`SELECT vector_id, metadata FROM ${indexName} ORDER BY rowid`)
  const corpus: CorpusChunk[] = []
  const ids = new Map<string, number>()
  for (const row of rows.rows) {
    const m = JSON.parse(row.metadata as string)
    ids.set(String(row.vector_id), corpus.length)
    corpus.push({
      fileId: m.fileId,
      filename: m.filename,
      chunkIndex: m.chunkIndex,
      text: m.text ?? '',
      section: m.section,
      sectionIndex: m.sectionIndex,
    })
  }
  // BM25 sees the heading path too: a query naming a section should find it
  const bm25 = buildBm25(corpus.map((c) => `${c.section ?? ''}\n${c.text}`))
  const entry = { key, corpus, ids, bm25 }
  corpusCache.set(kbId, entry)
  return entry
}

async function getEmbeddingModelString(kbId: number): Promise<string> {
  const rs = await getDatabase().execute('SELECT embedding_model FROM knowledge_base WHERE id = ?', [kbId])
  return (rs.rows[0]?.embedding_model as string) ?? ''
}

export async function searchKnowledgeBase(kbId: number, query: string) {
  try {
    log.debug(`[FILE] Searching knowledge base: kbId=${kbId}, query=${query}`)
    const embeddingInstance = await getEmbeddingProvider(kbId)
    const embedding = await embedMany({
      model: embeddingInstance,
      values: [query],
      // Embeddings are billable; network-error retries could double-charge.
      maxRetries: 0,
    })
    const vectorStore = getVectorStore()
    const indexName = `kb_${kbId}`
    const topK = DEFAULT_TOP_K
    const vectorResults = await vectorStore.query({
      indexName,
      queryVector: embedding.embeddings[0],
      topK: topK * CANDIDATE_FACTOR * 2,
    })
    const { corpus, ids, bm25 } = await loadCorpus(kbId)
    const vectorHits = vectorResults
      .map((r) => ({ doc: ids.get(String(r.id)) ?? -1, cosine: r.score }))
      .filter((h) => h.doc >= 0)

    // The cosine gate is calibrated for the built-in model; provider models get hybrid ordering only
    const localModel = (await getEmbeddingModelString(kbId)) === LOCAL_EMBEDDING_MODEL_STRING
    const candidates = fuseRankings(bm25, query, vectorHits).slice(0, topK * CANDIDATE_FACTOR)
    let { kept, best } = gateHybrid(candidates, localModel ? DEFAULT_COSINE_THRESHOLD : null, topK)

    try {
      const rerankInstance = await getRerankProvider(kbId)
      if (rerankInstance && kept.length > 1) {
        const asQueryResults = kept.map((k) => ({
          id: String(k.doc),
          score: k.score,
          metadata: { text: corpus[k.doc].text, section: corpus[k.doc].section },
        }))
        const reranked = await rerank(asQueryResults, query, rerankInstance, { topK })
        const byDoc = new Map(kept.map((k) => [String(k.doc), k]))
        kept = reranked.map((r) => byDoc.get(r.result.id)).filter((k) => k !== undefined)
      }
    } catch (e) {
      log.error(`[FILE] Failed to rerank: kbId=${kbId}, query=${query}`, e)
    }

    const results = expandToSections(corpus, kept).map((r) => ({
      ...r,
      chunkIndex: r.chunkIndexes[0],
    }))
    log.debug(
      `[FILE] Hybrid search: kbId=${kbId}, candidates=${candidates.length}, kept=${results.length}, bestCosine=${best.toFixed(3)}`
    )
    return results
  } catch (e) {
    log.error(`[FILE] Failed to search: kbId=${kbId}, query=${query}`, e)

    sentry.withScope((scope) => {
      scope.setTag('component', 'knowledge-base-file')
      scope.setTag('operation', 'search_knowledge_base')
      scope.setExtra('kbId', kbId)
      scope.setExtra('query', query)
      sentry.captureException(e)
    })

    throw new Error(`Failed to search knowledge base (id: ${kbId}). Please try again later.`)
  }
}

/** Sections of a file in order — what to read with readSection. */
export async function getFileOutline(kbId: number, fileId: number) {
  const { corpus } = await loadCorpus(kbId)
  return outlineOf(corpus, fileId)
}

const READ_SECTION_MAX_CHARS = 12000

/** A whole section of a file by its heading path (as shown by the outline or a search result). */
export async function readSection(kbId: number, fileId: number, section: string) {
  const { corpus } = await loadCorpus(kbId)
  const wanted = section.trim() === '(intro)' ? '' : section.trim()
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()
  let members = corpus.filter((c) => c.fileId === fileId && (c.section ?? '') === wanted)
  if (members.length === 0 && wanted) {
    // tolerate a partial path ("On Linux" for "Install › On Linux"), then a fragment of the heading
    members = corpus.filter((c) => c.fileId === fileId && norm(c.section ?? '').endsWith(norm(wanted)))
    if (members.length === 0) {
      const stems = tokenizeWords(wanted)
      members = corpus.filter((c) => {
        if (c.fileId !== fileId || !c.section) return false
        const heading = tokenizeWords(c.section.split(' › ').pop() ?? '')
        return stems.length > 0 && stems.every((s) => heading.includes(s))
      })
    }
  }
  if (members.length === 0) {
    return { found: false, outline: outlineOf(corpus, fileId) }
  }
  const sectionIndex = members[0].sectionIndex
  members = members.filter((c) => c.sectionIndex === sectionIndex).sort((a, b) => a.chunkIndex - b.chunkIndex)
  const text = members.map((c) => c.text).join('\n\n')
  const truncated = text.length > READ_SECTION_MAX_CHARS
  return {
    found: true,
    filename: members[0].filename,
    section: members[0].section || '(intro)',
    chunkIndexes: members.map((c) => c.chunkIndex),
    text: truncated ? text.slice(0, READ_SECTION_MAX_CHARS) : text,
    truncated,
    note: truncated
      ? 'Section is longer than one read; use read_file_chunks for the remaining chunk indexes.'
      : undefined,
  }
}

// Read chunks from vector store
export async function readChunks(kbId: number, chunks: { fileId: number; chunkIndex: number }[]) {
  try {
    log.debug(`[FILE] Reading chunks: kbId=${kbId}, chunks=${chunks.length}`)

    if (!chunks || chunks.length === 0) {
      return []
    }

    const indexName = `kb_${kbId}`
    const results: any[] = []

    // Use single SQL query to get all chunks at once
    log.debug(`[FILE] Using single SQL query via vectorStore.turso for ${chunks.length} chunks`)

    const vectorStore = getVectorStore()
    // Build composite IN condition to avoid SQLite's 999 variable limit
    const valuePlaceholders = chunks.map(() => '(?,?)').join(',')
    const condition = `(json_extract(metadata, '$.fileId'), json_extract(metadata, '$.chunkIndex')) IN (${valuePlaceholders})`

    // Flatten chunk parameters for the query
    const args = chunks.flatMap((c) => [c.fileId, c.chunkIndex])

    const sql = `SELECT metadata FROM ${indexName} WHERE ${condition}`
    log.debug(`[FILE] Executing SQL: ${sql}`)
    log.debug(`[FILE] With args:`, args)

    const queryResult = await (vectorStore as any).turso.execute({
      sql,
      args,
    })

    log.debug(`[FILE] Single SQL query returned ${queryResult.rows.length} results`)

    // Parse results and maintain the order requested by chunks array
    const foundChunks = queryResult.rows.map((row: any) => {
      const metadata = JSON.parse(row.metadata as string)
      return {
        fileId: metadata.fileId,
        filename: metadata.filename,
        chunkIndex: metadata.chunkIndex,
        text: metadata.text,
      }
    })

    // Maintain the order of the requested chunks
    for (const chunk of chunks) {
      const found = foundChunks.find(
        (fc: any) => Number(fc.fileId) === Number(chunk.fileId) && Number(fc.chunkIndex) === Number(chunk.chunkIndex)
      )
      if (found) {
        results.push(found)
      }
    }

    return results
  } catch (sqlErr: any) {
    log.error(`[FILE] Single SQL query failed:`, sqlErr)
    sentry.withScope((scope) => {
      scope.setTag('component', 'knowledge-base-file')
      scope.setTag('operation', 'read_chunks')
      scope.setExtra('kbId', kbId)
      scope.setExtra('chunkCount', chunks.length)
      sentry.captureException(sqlErr)
    })
    throw sqlErr
  }
}
