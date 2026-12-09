import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { app, ipcMain } from 'electron'
import {
  VOICE_MAX_SECONDS,
  VOICE_MODELS,
  VOICE_SAMPLE_RATE,
  VOICE_VAD_FILE,
  type VoiceFile,
  type VoiceModelId,
  type VoiceStatus,
  type VoiceTranscribeResult,
  voiceDownloadBytes,
} from '../../shared/voice'
import { getLogger } from '../util'

const log = getLogger('voice')

/**
 * Voice input, the part in the main process. The window records (16 kHz mono) and sends the samples here;
 * Whisper (sherpa-onnx, int8, on the CPU) turns them into text. Silero VAD finds the speech first: a long
 * recording is cut at pauses into pieces Whisper can take (30 s at most), and a recording of silence
 * gives nothing, instead of the "Thanks for watching" Whisper invents for silence.
 *
 * Models: userData/models/voice/whisper-<id>/ and silero-vad/, downloaded on request, sha256 checked.
 * Everything here is asynchronous (load, decode), so the app stays responsive while it recognizes.
 */

const IDLE_UNLOAD_MS = 10 * 60 * 1000
/** Whisper takes 30 s at most; pieces are cut at pauses, and by force at this length */
const MAX_PIECE_SECONDS = 25
const VAD_WINDOW = 512
/**
 * sherpa stops a Whisper decode at 6 tokens per second of audio, which cuts the end off speech in languages
 * that need more tokens per word (Russian: 8 to 12 a second). The model's own limit still ends a runaway decode.
 */
const MAX_TOKENS_PER_SECOND = '20'

export const voiceRoot = () => path.join(app.getPath('userData'), 'models', 'voice')
const modelDir = (id: VoiceModelId) => path.join(voiceRoot(), `whisper-${id}`)
const vadDir = () => path.join(voiceRoot(), 'silero-vad')

async function hasFiles(dir: string, files: VoiceFile[]): Promise<boolean> {
  try {
    for (const f of files) {
      if ((await stat(path.join(dir, f.name))).size !== f.bytes) return false
    }
    return true
  } catch {
    return false
  }
}

export async function isInstalled(id: VoiceModelId): Promise<boolean> {
  return (await hasFiles(modelDir(id), VOICE_MODELS[id].files)) && (await hasFiles(vadDir(), [VOICE_VAD_FILE]))
}

// ---------- download ----------

let downloading: { model: VoiceModelId; received: number; total: number; abort: AbortController } | null = null
let lastError: { model: VoiceModelId; message: string } | null = null

export async function getStatus(id: VoiceModelId): Promise<VoiceStatus> {
  const dir = modelDir(id)
  if (downloading?.model === id) {
    return { model: id, state: 'downloading', dir, received: downloading.received, total: downloading.total }
  }
  if (await isInstalled(id)) return { model: id, state: 'installed', dir }
  if (lastError?.model === id) return { model: id, state: 'error', dir, error: lastError.message }
  return { model: id, state: 'not-installed', dir }
}

/** Downloads one file, checking its sha256 as it arrives; the file only appears under its name when it is right */
export async function downloadFile(file: VoiceFile, dir: string, signal: AbortSignal, onBytes: (n: number) => void) {
  const res = await fetch(file.url, { signal, redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}) for ${file.name}`)
  const hash = createHash('sha256')
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      hash.update(chunk)
      onBytes(chunk.byteLength)
      controller.enqueue(chunk)
    },
  })
  const target = path.join(dir, file.name)
  await pipeline(Readable.fromWeb(res.body.pipeThrough(counter) as never), createWriteStream(`${target}.part`), {
    signal,
  })
  const actual = hash.digest('hex')
  if (actual !== file.sha256) {
    await rm(`${target}.part`, { force: true })
    throw new Error(
      `${file.name}: checksum mismatch (expected ${file.sha256}, got ${actual}); the download was discarded`
    )
  }
  await rename(`${target}.part`, target)
}

export async function downloadModel(id: VoiceModelId): Promise<void> {
  if (downloading) return
  const abort = new AbortController()
  downloading = { model: id, received: 0, total: voiceDownloadBytes(id), abort }
  lastError = null
  const state = downloading
  try {
    const wanted: { dir: string; files: VoiceFile[] }[] = [
      { dir: vadDir(), files: [VOICE_VAD_FILE] },
      { dir: modelDir(id), files: VOICE_MODELS[id].files },
    ]
    for (const part of wanted) {
      // files that are already there (a download that was interrupted) are not fetched again
      await mkdir(part.dir, { recursive: true })
      for (const file of part.files) {
        if (await hasFiles(part.dir, [file])) {
          state.received += file.bytes
          continue
        }
        await downloadFile(file, part.dir, abort.signal, (n) => {
          state.received += n
        })
      }
    }
    log.info(`voice model ${id} installed to ${modelDir(id)}`)
  } catch (err) {
    if (!abort.signal.aborted) {
      lastError = { model: id, message: (err as Error).message }
      log.error(`voice model ${id} download failed`, err)
    }
  } finally {
    downloading = null
  }
}

export function cancelDownload() {
  downloading?.abort.abort()
}

export async function deleteModel(id: VoiceModelId): Promise<void> {
  if (recognizerCache?.model === id) unloadRecognizer()
  await rm(modelDir(id), { recursive: true, force: true })
}

// ---------- recognition ----------

type Sherpa = typeof import('sherpa-onnx-node')
type Recognizer = Awaited<ReturnType<Sherpa['OfflineRecognizer']['createAsync']>>

let sherpaModule: Promise<Sherpa> | null = null
const loadSherpa = () => {
  sherpaModule ??= import('sherpa-onnx-node').then((m) => (m as unknown as { default?: Sherpa }).default ?? m)
  return sherpaModule
}

let recognizerCache: { model: VoiceModelId; language: string; recognizer: Recognizer; timer: NodeJS.Timeout } | null =
  null

function unloadRecognizer() {
  if (recognizerCache) clearTimeout(recognizerCache.timer)
  recognizerCache = null
}

async function getRecognizer(sherpa: Sherpa, id: VoiceModelId, language: string): Promise<Recognizer> {
  if (recognizerCache && (recognizerCache.model !== id || recognizerCache.language !== language)) unloadRecognizer()
  if (!recognizerCache) {
    const dir = modelDir(id)
    const started = Date.now()
    const recognizer = await sherpa.OfflineRecognizer.createAsync({
      featConfig: { sampleRate: VOICE_SAMPLE_RATE, featureDim: 80 },
      modelConfig: {
        whisper: {
          encoder: path.join(dir, 'encoder.int8.onnx'),
          decoder: path.join(dir, 'decoder.int8.onnx'),
          language,
          task: 'transcribe',
          tailPaddings: -1,
        },
        tokens: path.join(dir, 'tokens.txt'),
        numThreads: Math.max(2, Math.min(4, Math.floor((await import('node:os')).cpus().length / 2))),
        provider: 'cpu',
        debug: 0,
      },
    })
    log.info(`voice model ${id} loaded in ${Date.now() - started} ms`)
    recognizerCache = { model: id, language, recognizer, timer: setTimeout(unloadRecognizer, IDLE_UNLOAD_MS) }
    recognizerCache.timer.unref?.()
  } else {
    // used again: the idle clock starts over
    clearTimeout(recognizerCache.timer)
    recognizerCache.timer = setTimeout(unloadRecognizer, IDLE_UNLOAD_MS)
    recognizerCache.timer.unref?.()
  }
  return recognizerCache.recognizer
}

const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve))

/** The speech in a recording, in pieces of at most MAX_PIECE_SECONDS, cut at pauses */
export async function speechPieces(sherpa: Sherpa, samples: Float32Array): Promise<Float32Array[]> {
  const vad = new sherpa.Vad(
    {
      sileroVad: {
        model: path.join(vadDir(), VOICE_VAD_FILE.name),
        threshold: 0.5,
        minSpeechDuration: 0.25,
        minSilenceDuration: 0.5,
        maxSpeechDuration: MAX_PIECE_SECONDS,
        windowSize: VAD_WINDOW,
      },
      sampleRate: VOICE_SAMPLE_RATE,
      debug: false,
      numThreads: 1,
    },
    60
  )
  const pieces: Float32Array[] = []
  const drain = () => {
    while (!vad.isEmpty()) {
      // a copy: the segment's memory belongs to the detector
      pieces.push(new Float32Array(vad.front(false).samples))
      vad.pop()
    }
  }
  for (let i = 0, n = 0; i + VAD_WINDOW <= samples.length; i += VAD_WINDOW, n++) {
    vad.acceptWaveform(samples.subarray(i, i + VAD_WINDOW))
    drain()
    // a minute of audio takes about a second here: let the app breathe now and then
    if (n % 400 === 399) await yieldToEventLoop()
  }
  vad.flush()
  drain()
  return pieces
}

function toFloat32(data: unknown): Float32Array | null {
  if (data instanceof Float32Array) return data
  if (data instanceof ArrayBuffer) return new Float32Array(data)
  if (ArrayBuffer.isView(data)) {
    const view = data as ArrayBufferView
    return new Float32Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength))
  }
  return null
}

// one recording at a time: the next waits for the one before it
let queue: Promise<unknown> = Promise.resolve()

export function transcribe(data: unknown, id: VoiceModelId, language: string): Promise<VoiceTranscribeResult> {
  const run = queue.then(() => transcribeNow(data, id, language))
  queue = run.catch(() => undefined)
  return run
}

async function transcribeNow(data: unknown, id: VoiceModelId, language: string): Promise<VoiceTranscribeResult> {
  const samples = toFloat32(data)
  if (!samples) return { ok: false, error: 'No audio was received.' }
  if (samples.length > (VOICE_MAX_SECONDS + 5) * VOICE_SAMPLE_RATE) {
    return { ok: false, code: 'too-long', error: `The recording is longer than ${VOICE_MAX_SECONDS / 60} minutes.` }
  }
  if (!VOICE_MODELS[id] || !(await isInstalled(id))) {
    return { ok: false, code: 'not-installed', error: 'The speech model is not installed.' }
  }
  const started = Date.now()
  try {
    const sherpa = await loadSherpa()
    const pieces = await speechPieces(sherpa, samples)
    if (pieces.length === 0) return { ok: true, text: '', seconds: (Date.now() - started) / 1000 }
    const recognizer = await getRecognizer(sherpa, id, language)
    const texts: string[] = []
    for (const piece of pieces) {
      const stream = recognizer.createStream()
      stream.setOption('max_tokens_per_second', MAX_TOKENS_PER_SECOND)
      stream.acceptWaveform({ sampleRate: VOICE_SAMPLE_RATE, samples: piece })
      await recognizer.decodeAsync(stream)
      const text = recognizer.getResult(stream).text.trim()
      if (text) texts.push(text)
    }
    const seconds = (Date.now() - started) / 1000
    log.info(
      `voice: ${(samples.length / VOICE_SAMPLE_RATE).toFixed(1)} s of audio, ${pieces.length} pieces, ${seconds.toFixed(1)} s`
    )
    return { ok: true, text: texts.join(' '), seconds }
  } catch (err) {
    log.error('voice: recognition failed', err)
    return { ok: false, error: (err as Error).message || String(err) }
  }
}

const isModelId = (v: unknown): v is VoiceModelId => v === 'base' || v === 'small'

export function registerVoiceHandlers() {
  ipcMain.handle('voice:status', (_e, id: unknown) => getStatus(isModelId(id) ? id : 'base'))
  ipcMain.handle('voice:download', (_e, id: unknown) => {
    const model = isModelId(id) ? id : 'base'
    void downloadModel(model) // in the background: the page polls the status
    return getStatus(model)
  })
  ipcMain.handle('voice:cancel-download', () => cancelDownload())
  ipcMain.handle('voice:delete', async (_e, id: unknown) => {
    if (isModelId(id)) await deleteModel(id)
    return getStatus(isModelId(id) ? id : 'base')
  })
  ipcMain.handle('voice:transcribe', (_e, data: unknown, id: unknown, language: unknown) =>
    transcribe(data, isModelId(id) ? id : 'base', typeof language === 'string' ? language : '')
  )
}
