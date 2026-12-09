/**
 * Voice input: speech to text with Whisper, run on the computer (sherpa-onnx in the main process, see
 * src/main/voice). The window records, the main process recognizes; nothing leaves the computer except
 * the one-time download of the model files from Hugging Face.
 */

export const VOICE_SAMPLE_RATE = 16000
/** A recording stops by itself at this length (and is recognized as usual) */
export const VOICE_MAX_SECONDS = 600

export type VoiceModelId = 'base' | 'small'

export interface VoiceFile {
  /** name in the model folder */
  name: string
  url: string
  sha256: string
  bytes: number
}

export interface VoiceModelSpec {
  id: VoiceModelId
  /** Whisper size, as it is called */
  label: string
  files: VoiceFile[]
}

const HF = 'https://huggingface.co'
// Files are pinned to a commit of the repository, and checked against their sha256
const BASE = `${HF}/csukuangfj/sherpa-onnx-whisper-base/resolve/bb53ee204431c90d314c1cc08d28d23e5b7927cc`
const SMALL = `${HF}/csukuangfj/sherpa-onnx-whisper-small/resolve/8f3c18b358db4d1f2fc1eae49d75cd20989e4309`

/** Silero VAD (MIT): finds the speech in a recording, so that long ones are cut at pauses and silence is not "recognized" */
export const VOICE_VAD_FILE: VoiceFile = {
  name: 'silero_vad.onnx',
  url: `${HF}/onnx-community/silero-vad/resolve/e71cae966052b992a7eca6b17738916ce0eca4ec/onnx/model.onnx`,
  sha256: 'a4a068cd6cf1ea8355b84327595838ca748ec29a25bc91fc82e6c299ccdc5808',
  bytes: 2243022,
}

export const VOICE_MODELS: Record<VoiceModelId, VoiceModelSpec> = {
  base: {
    id: 'base',
    label: 'Whisper base',
    files: [
      {
        name: 'encoder.int8.onnx',
        url: `${BASE}/base-encoder.int8.onnx`,
        sha256: '0b8fb1304b6109976038efff5ace81720e00386f3ff6b54ee8c75291ca0a1e11',
        bytes: 29120534,
      },
      {
        name: 'decoder.int8.onnx',
        url: `${BASE}/base-decoder.int8.onnx`,
        sha256: '9759d217388a01b3a4c7c15533201067b48ae819c4daafc8624e64b9409dc02d',
        bytes: 130672026,
      },
      {
        name: 'tokens.txt',
        url: `${BASE}/base-tokens.txt`,
        sha256: 'b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126',
        bytes: 816730,
      },
    ],
  },
  small: {
    id: 'small',
    label: 'Whisper small',
    files: [
      {
        name: 'encoder.int8.onnx',
        url: `${SMALL}/small-encoder.int8.onnx`,
        sha256: '4cbe7b22fa9026b843b60a68640c747de05bafb1a11b57edc0e66c232d9f33a9',
        bytes: 112442483,
      },
      {
        name: 'decoder.int8.onnx',
        url: `${SMALL}/small-decoder.int8.onnx`,
        sha256: 'acad50b5c782696e91b55914cc5ab4f756f1532f76e22aa6fc615f39fb69a8ee',
        bytes: 262226114,
      },
      {
        name: 'tokens.txt',
        url: `${SMALL}/small-tokens.txt`,
        sha256: 'b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126',
        bytes: 816730,
      },
    ],
  },
}

/** What a model costs to download, VAD included */
export function voiceDownloadBytes(id: VoiceModelId): number {
  return VOICE_MODELS[id].files.reduce((n, f) => n + f.bytes, VOICE_VAD_FILE.bytes)
}

/** Languages of the settings list: Whisper's codes ('' = detect it) */
export const VOICE_LANGUAGES: { code: string; label: string }[] = [
  { code: '', label: 'Detect automatically' },
  { code: 'ru', label: 'Русский' },
  { code: 'en', label: 'English' },
  { code: 'uk', label: 'Українська' },
  { code: 'de', label: 'Deutsch' },
  { code: 'fr', label: 'Français' },
  { code: 'es', label: 'Español' },
  { code: 'it', label: 'Italiano' },
  { code: 'pt', label: 'Português' },
  { code: 'pl', label: 'Polski' },
  { code: 'tr', label: 'Türkçe' },
  { code: 'nl', label: 'Nederlands' },
  { code: 'zh', label: '中文' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'ar', label: 'العربية' },
]

export type VoiceState = 'not-installed' | 'downloading' | 'installed' | 'error'

export interface VoiceStatus {
  model: VoiceModelId
  state: VoiceState
  /** where the model files are */
  dir: string
  received?: number
  total?: number
  error?: string
}

export interface VoiceSettings {
  model?: VoiceModelId
  language?: string
}

export type VoiceTranscribeResult =
  | { ok: true; text: string; seconds: number }
  | { ok: false; error: string; code?: 'not-installed' | 'too-long' | 'busy' }
