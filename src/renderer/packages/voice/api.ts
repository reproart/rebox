import type { VoiceModelId, VoiceStatus, VoiceTranscribeResult } from '@shared/voice'

/** The main process's side of voice input (src/main/voice), over IPC; only there on desktop */
const invoke = <T>(channel: string, ...args: unknown[]) => window.electronAPI.invoke(channel, ...args) as Promise<T>

export const voiceAvailable = () => typeof window !== 'undefined' && !!window.electronAPI?.invoke

export const voiceApi = {
  status: (model: VoiceModelId) => invoke<VoiceStatus>('voice:status', model),
  download: (model: VoiceModelId) => invoke<VoiceStatus>('voice:download', model),
  cancelDownload: () => invoke<void>('voice:cancel-download'),
  remove: (model: VoiceModelId) => invoke<VoiceStatus>('voice:delete', model),
  transcribe: (samples: Float32Array, model: VoiceModelId, language: string) =>
    invoke<VoiceTranscribeResult>('voice:transcribe', samples, model, language),
}
