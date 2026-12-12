import { OggOpusDecoder } from 'ogg-opus-decoder'
import { VOICE_SAMPLE_RATE } from '../../shared/voice'

/**
 * Telegram voice messages are Ogg/Opus; the speech recognizer takes mono samples at 16 kHz (see src/main/voice).
 * The decoder is a small WASM module, so nothing outside the app (no ffmpeg) is needed.
 */

/** All channels averaged into one, then brought to the recognizer's sample rate (each new sample is the mean of the old ones it covers) */
export function toMono16k(channels: Float32Array[], sampleRate: number): Float32Array {
  const length = channels[0]?.length ?? 0
  if (length === 0) return new Float32Array(0)
  const mono = new Float32Array(length)
  for (const channel of channels) {
    for (let i = 0; i < length; i++) mono[i] += channel[i] / channels.length
  }
  if (sampleRate === VOICE_SAMPLE_RATE) return mono
  const ratio = sampleRate / VOICE_SAMPLE_RATE
  const out = new Float32Array(Math.floor(length / ratio))
  for (let i = 0; i < out.length; i++) {
    const from = Math.floor(i * ratio)
    const to = Math.min(length, Math.max(from + 1, Math.floor((i + 1) * ratio)))
    let sum = 0
    for (let j = from; j < to; j++) sum += mono[j]
    out[i] = sum / (to - from)
  }
  return out
}

/** The samples of an Ogg/Opus recording, ready for the recognizer. Throws when the data is not Ogg/Opus. */
export async function decodeOggOpus(data: Uint8Array): Promise<Float32Array> {
  const decoder = new OggOpusDecoder()
  try {
    await decoder.ready
    const decoded = await decoder.decodeFile(data)
    if (decoded.samplesDecoded === 0) throw new Error('No audio in the voice message')
    return toMono16k(decoded.channelData, decoded.sampleRate)
  } finally {
    decoder.free()
  }
}
