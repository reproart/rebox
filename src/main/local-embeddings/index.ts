import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { EmbeddingModel } from 'ai'
import { app } from 'electron'
import {
  LOCAL_EMBEDDING_MODEL_ID,
  LOCAL_EMBEDDING_PROVIDER_ID,
  type LocalEmbeddingsStatus,
} from '../../shared/local-embeddings'
import { getSettings } from '../store-node'
import { getLogger } from '../util'
import { EMBEDDINGS_FILE, float32BitsToFloat16, SCORES_FILE, StaticModel, VOCAB_FILE } from './model2vec'

const log = getLogger('local-embeddings')

const HF_REPO = 'minishlab/potion-multilingual-128M'
/** A fixed commit of the repository: the files can't change under us */
const HF_REVISION = '73908c3438cf03b6a01bcb9611d62b23d0726f08'
const HF_FILES = { tokenizer: 'tokenizer.json', weights: 'model.safetensors' }
/** SHA-256 of the files at HF_REVISION (from the Hub's LFS metadata) */
const HF_SHA256: Record<string, string> = {
  [HF_FILES.tokenizer]: '19f1909063da3cfe3bd83a782381f040dccea475f4816de11116444a73e1b6a1',
  [HF_FILES.weights]: '14b5eb39cb4ce5666da8ad1f3dc6be4346e9b2d601c073302fa0a31bf7943397',
}

async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

/** Throws when a downloaded file is not exactly the expected one */
export async function verifyDownload(file: string, expected: string): Promise<void> {
  const actual = await sha256File(file)
  if (actual !== expected) {
    throw new Error(
      `${path.basename(file)}: checksum mismatch (expected ${expected}, got ${actual}); the download was discarded`
    )
  }
}
/** Unload the 256 MB matrix after this long without use */
const IDLE_UNLOAD_MS = 10 * 60 * 1000

function defaultModelDir(): string {
  return path.join(app.getPath('userData'), 'models', LOCAL_EMBEDDING_MODEL_ID)
}

export function getModelDir(): string {
  return getSettings().localEmbeddings?.modelDir || defaultModelDir()
}

async function isModelDir(dir: string): Promise<boolean> {
  try {
    const [v, e] = await Promise.all([stat(path.join(dir, VOCAB_FILE)), stat(path.join(dir, EMBEDDINGS_FILE))])
    return v.isFile() && e.isFile()
  } catch {
    return false
  }
}

// ---------- runtime model (lazy, unloaded when idle) ----------

let modelPromise: Promise<StaticModel> | null = null
let modelDirLoaded = ''
let idleTimer: NodeJS.Timeout | null = null

function touch() {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    log.info('unloading local embedding model after idle')
    modelPromise = null
    modelDirLoaded = ''
  }, IDLE_UNLOAD_MS)
  idleTimer.unref?.()
}

/**
 * An install made before the exact tokenizer existed has no scores.bin. Its vectors would not match the reference
 * model, so the file is fetched (2 MB: only tokenizer.json, checked by its SHA-256) instead of asking for a new 530 MB download.
 * Only the app's own folder is upgraded: a folder chosen by the user holds somebody else's files.
 */
let scoresUpgrade: Promise<void> | null = null

async function ensureScores(dir: string): Promise<void> {
  if (await exists(path.join(dir, SCORES_FILE))) return
  if (getSettings().localEmbeddings?.modelDir) {
    throw new Error(
      `${SCORES_FILE} is missing in the local embedding model folder ${dir}. Take the model files from the app's own download (Settings → Knowledge Base) or add ${SCORES_FILE}.`
    )
  }
  scoresUpgrade ??= fetchScores(dir).finally(() => {
    scoresUpgrade = null
  })
  await scoresUpgrade
}

async function exists(file: string): Promise<boolean> {
  return stat(file).then(
    (s) => s.isFile(),
    () => false
  )
}

async function fetchScores(dir: string): Promise<void> {
  log.info('local embedding model has no scores.bin: fetching tokenizer.json to add it')
  const tmp = path.join(dir, `${HF_FILES.tokenizer}.part`)
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 120_000)
  try {
    const url = `https://huggingface.co/${HF_REPO}/resolve/${HF_REVISION}/${HF_FILES.tokenizer}`
    await downloadFile(url, tmp, ctl.signal, () => undefined)
    await verifyDownload(tmp, HF_SHA256[HF_FILES.tokenizer])
    const scores = extractScores(await readFile(tmp, 'utf8'))
    const vocabSize = Object.keys(JSON.parse(await readFile(path.join(dir, VOCAB_FILE), 'utf8'))).length
    if (scores.byteLength !== vocabSize * 4) {
      throw new Error(`the tokenizer has ${scores.byteLength / 4} tokens, the installed vocabulary ${vocabSize}`)
    }
    const out = path.join(dir, SCORES_FILE)
    await writeFile(`${out}.part`, scores)
    await rename(`${out}.part`, out)
    log.info('scores.bin added to the local embedding model')
  } catch (err) {
    throw new Error(
      `The local embedding model needs a one-time update (2 MB from huggingface.co) and it failed: ${(err as Error).message}`
    )
  } finally {
    clearTimeout(timer)
    await rm(tmp, { force: true }).catch(() => undefined)
    await rm(path.join(dir, `${SCORES_FILE}.part`), { force: true }).catch(() => undefined)
  }
}

export async function getLocalModel(): Promise<StaticModel> {
  const dir = getModelDir()
  if (!modelPromise || modelDirLoaded !== dir) {
    if (!(await isModelDir(dir))) {
      throw new Error('Local embedding model is not installed. Download it in Settings → Knowledge Base.')
    }
    await ensureScores(dir)
    // another caller may have loaded it while the upgrade above ran
    if (!modelPromise || modelDirLoaded !== dir) {
      modelDirLoaded = dir
      const started = Date.now()
      const loading = StaticModel.load(dir).then((m) => {
        log.info(`local embedding model loaded in ${Date.now() - started}ms: dim=${m.dim}, vocab=${m.vocabSize}`)
        return m
      })
      modelPromise = loading
      loading.catch(() => {
        if (modelPromise === loading) {
          modelPromise = null
          modelDirLoaded = ''
        }
      })
    }
  }
  touch()
  return modelPromise
}

export async function isLocalEmbeddingInstalled(): Promise<boolean> {
  return isModelDir(getModelDir())
}

/** The model as a plain function for the searches by meaning, or null when it is not installed or does not load */
export async function getLocalEncoder(): Promise<((text: string) => Float32Array) | null> {
  if (!(await isLocalEmbeddingInstalled())) return null
  try {
    const model = await getLocalModel()
    return (text) => model.encode(text)
  } catch (e) {
    log.warn('the local embedding model did not load', e)
    return null
  }
}

/** AI SDK embedding model backed by the local model2vec model. */
export function createLocalEmbeddingModel(): EmbeddingModel {
  return {
    specificationVersion: 'v3',
    provider: LOCAL_EMBEDDING_PROVIDER_ID,
    modelId: LOCAL_EMBEDDING_MODEL_ID,
    maxEmbeddingsPerCall: 2048,
    supportsParallelCalls: false,
    async doEmbed({ values }) {
      const model = await getLocalModel()
      return { embeddings: values.map((value) => Array.from(model.encode(value))), warnings: [] }
    },
  }
}

// ---------- download + conversion ----------

let status: Omit<LocalEmbeddingsStatus, 'dir' | 'customDir'> = { state: 'not-installed' }
let abortController: AbortController | null = null

export async function getStatus(): Promise<LocalEmbeddingsStatus> {
  const dir = getModelDir()
  const customDir = !!getSettings().localEmbeddings?.modelDir
  if (status.state === 'downloading' || status.state === 'converting') return { ...status, dir, customDir }
  if (await isModelDir(dir)) return { state: 'installed', dir, customDir }
  return { ...status, state: status.state === 'error' ? 'error' : 'not-installed', dir, customDir }
}

async function downloadFile(url: string, dest: string, signal: AbortSignal, onBytes: (n: number) => void) {
  const res = await fetch(url, { signal, redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}) for ${url}`)
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      onBytes(chunk.byteLength)
      controller.enqueue(chunk)
    },
  })
  await pipeline(Readable.fromWeb(res.body.pipeThrough(counter) as never), createWriteStream(dest), { signal })
}

async function contentLength(url: string, signal: AbortSignal): Promise<number> {
  const res = await fetch(url, { method: 'HEAD', signal, redirect: 'follow' })
  return Number(res.headers.get('content-length') || 0)
}

/** tokenizer.json → {"token": id}; Unigram vocab is [[token, score], ...] with id = index. */
export function extractVocab(tokenizerJson: string): Record<string, number> {
  const parsed = JSON.parse(tokenizerJson) as { model?: { vocab?: unknown } }
  const raw = parsed.model?.vocab
  if (Array.isArray(raw)) {
    const vocab: Record<string, number> = {}
    raw.forEach((pair, id) => {
      vocab[String((pair as unknown[])[0])] = id
    })
    return vocab
  }
  if (raw && typeof raw === 'object') return raw as Record<string, number>
  throw new Error('tokenizer.json has no model.vocab')
}

/** tokenizer.json → the Unigram score of every vocabulary row (same order as extractVocab ids), as float32 bytes. */
export function extractScores(tokenizerJson: string): Uint8Array {
  const parsed = JSON.parse(tokenizerJson) as { model?: { vocab?: unknown } }
  const raw = parsed.model?.vocab
  if (!Array.isArray(raw)) throw new Error('tokenizer.json has no Unigram vocab with scores')
  const scores = new Float32Array(raw.length)
  raw.forEach((pair, id) => {
    scores[id] = Number((pair as unknown[])[1])
  })
  return new Uint8Array(scores.buffer)
}

/** Streams the F32 "embeddings" tensor out of model.safetensors into a v1 float16 embeddings.bin. */
export async function convertSafetensorsToF16(src: string, dest: string, vocabSize: number): Promise<void> {
  const fd = await open(src, 'r')
  const out = await open(dest, 'w')
  try {
    // plain Uint8Array/DataView for fs calls: the pinned @types/node 20 Buffer doesn't type-check as one on TS 5.9
    const lenBytes = new Uint8Array(8)
    await fd.read(lenBytes, 0, 8, 0)
    const headerLen = Number(new DataView(lenBytes.buffer).getBigUint64(0, true))
    const headerBytes = new Uint8Array(headerLen)
    await fd.read(headerBytes, 0, headerLen, 8)
    const header = JSON.parse(new TextDecoder().decode(headerBytes)) as Record<
      string,
      { dtype: string; shape: number[]; data_offsets: [number, number] }
    >
    const meta = header.embeddings ?? header.embedding ?? header.weight
    if (!meta) throw new Error(`no embeddings tensor in safetensors (has: ${Object.keys(header).join(', ')})`)
    if (meta.dtype !== 'F32' || meta.shape.length !== 2) {
      throw new Error(`unexpected tensor ${meta.dtype} ${JSON.stringify(meta.shape)}`)
    }
    const [rows, dim] = meta.shape
    if (rows !== vocabSize) throw new Error(`tensor has ${rows} rows but vocabulary has ${vocabSize} tokens`)

    const head = new Uint8Array(16)
    head.set([0x4d, 0x32, 0x56, 0x00, 1, 1, 0, 0]) // "M2V\0", version 1, dtype f16
    const headView = new DataView(head.buffer)
    headView.setUint32(8, rows, true)
    headView.setUint32(12, dim, true)
    await out.write(head, 0, 16, 0)

    const dataStart = 8 + headerLen + meta.data_offsets[0]
    const total = rows * dim
    const CHUNK = 1 << 20 // floats per step (4 MB in, 2 MB out)
    // little-endian host (x64/arm64) and file: typed views map 1:1 onto the bytes
    const inBits = new Uint32Array(CHUNK)
    const outHalf = new Uint16Array(CHUNK)
    const inBuf = new Uint8Array(inBits.buffer)
    const outBuf = new Uint8Array(outHalf.buffer)
    for (let done = 0; done < total; done += CHUNK) {
      const n = Math.min(CHUNK, total - done)
      const { bytesRead } = await fd.read(inBuf, 0, n * 4, dataStart + done * 4)
      if (bytesRead !== n * 4) throw new Error('safetensors file is truncated')
      for (let i = 0; i < n; i++) outHalf[i] = float32BitsToFloat16(inBits[i])
      await out.write(outBuf, 0, n * 2, 16 + done * 2)
    }
  } finally {
    await fd.close()
    await out.close()
  }
}

export async function downloadModel(): Promise<void> {
  if (status.state === 'downloading' || status.state === 'converting') return
  const finalDir = defaultModelDir()
  const workDir = `${finalDir}.download`
  abortController = new AbortController()
  const { signal } = abortController
  status = { state: 'downloading', received: 0, total: 0 }
  try {
    await rm(workDir, { recursive: true, force: true })
    await mkdir(workDir, { recursive: true })
    const base = `https://huggingface.co/${HF_REPO}/resolve/${HF_REVISION}`
    const urls = [`${base}/${HF_FILES.tokenizer}`, `${base}/${HF_FILES.weights}`]
    const sizes = await Promise.all(urls.map((u) => contentLength(u, signal).catch(() => 0)))
    status.total = sizes.reduce((a, b) => a + b, 0)
    const onBytes = (n: number) => {
      status.received = (status.received ?? 0) + n
    }
    await downloadFile(urls[0], path.join(workDir, HF_FILES.tokenizer), signal, onBytes)
    await downloadFile(urls[1], path.join(workDir, HF_FILES.weights), signal, onBytes)
    for (const name of [HF_FILES.tokenizer, HF_FILES.weights]) {
      await verifyDownload(path.join(workDir, name), HF_SHA256[name])
    }

    status = { state: 'converting' }
    const vocab = extractVocab(await readFile(path.join(workDir, HF_FILES.tokenizer), 'utf8'))
    const size = Object.keys(vocab).length
    await writeFile(path.join(workDir, VOCAB_FILE), JSON.stringify(vocab))
    await writeFile(
      path.join(workDir, SCORES_FILE),
      extractScores(await readFile(path.join(workDir, HF_FILES.tokenizer), 'utf8'))
    )
    await convertSafetensorsToF16(path.join(workDir, HF_FILES.weights), path.join(workDir, EMBEDDINGS_FILE), size)
    await rm(path.join(workDir, HF_FILES.weights), { force: true })
    await rm(path.join(workDir, HF_FILES.tokenizer), { force: true })

    // sanity check before publishing the folder
    const model = await StaticModel.load(workDir)
    if (!model.encode('проверка модели').some((x) => x !== 0)) throw new Error('model produced an empty embedding')

    await rm(finalDir, { recursive: true, force: true })
    await rename(workDir, finalDir)
    status = { state: 'installed' }
    log.info(`local embedding model installed to ${finalDir}`)
  } catch (err) {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
    status = signal.aborted ? { state: 'not-installed' } : { state: 'error', error: (err as Error).message }
    if (!signal.aborted) log.error('local embedding model download failed', err)
  } finally {
    abortController = null
  }
}

export function cancelDownload() {
  abortController?.abort()
}

/** Validates a folder with vocab.json + embeddings.bin (e.g. go_proxy_min's memory/.model). */
export async function validateModelDir(dir: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await isModelDir(dir))) return { ok: false, error: `${VOCAB_FILE} and ${EMBEDDINGS_FILE} not found in ${dir}` }
  try {
    await ensureScores(dir)
    const model = await StaticModel.load(dir)
    if (!model.encode('проверка модели').some((x) => x !== 0))
      return { ok: false, error: 'model produced an empty embedding' }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}
