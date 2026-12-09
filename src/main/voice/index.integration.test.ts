// @vitest-environment node
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

/**
 * Recognition with the real model and the real sherpa-onnx, on audio files. Needs the model on disk, so it
 * runs only when REBOX_VOICE_HOME points to a folder holding models/voice/whisper-base and silero-vad
 * (what the app downloads), and REBOX_VOICE_WAVS to a folder with en.wav (English) and ru.wav (Russian):
 *   REBOX_VOICE_HOME=… REBOX_VOICE_WAVS=… pnpm exec vitest run src/main/voice/index.integration.test.ts
 */
const home = vi.hoisted(() => process.env.REBOX_VOICE_HOME ?? '')
const wavs = process.env.REBOX_VOICE_WAVS ?? ''

vi.mock('electron', () => ({ app: { getPath: () => home }, ipcMain: { handle: () => undefined } }))

describe.skipIf(!home || !wavs)('voice recognition with the real model', () => {
  async function samples(file: string) {
    const sherpa = (await import('sherpa-onnx-node')) as unknown as {
      default: { readWave(f: string, external: boolean): { samples: Float32Array; sampleRate: number } }
    }
    const wave = sherpa.default.readWave(path.join(wavs, file), false)
    expect(wave.sampleRate).toBe(16000)
    return wave.samples
  }

  it('recognizes English', async () => {
    const voice = await import('./index')
    const res = await voice.transcribe(await samples('en.wav'), 'base', '')
    expect(res).toMatchObject({ ok: true })
    expect(res.ok && res.text.toLowerCase()).toContain('early nightfall')
  }, 120_000)

  it('recognizes Russian with the language detected, and with it given', async () => {
    const voice = await import('./index')
    const audio = await samples('ru.wav')
    for (const language of ['', 'ru']) {
      const res = await voice.transcribe(audio, 'base', language)
      expect(res.ok && res.text.toLowerCase(), `language "${language}"`).toMatch(/похвал|надежд|любви/)
    }
  }, 120_000)

  it('does not cut the end of a Russian phrase (sherpa stops at 6 tokens a second by default)', async () => {
    const voice = await import('./index')
    // the first 8 seconds of the recording, cut in the middle of the last word
    const audio = (await samples('ru.wav')).subarray(0, 16000 * 8)
    const res = await voice.transcribe(audio, 'base', 'ru')
    expect(res.ok && res.text.trim()).toMatch(/украдкой на песне грешки\.$/)
  }, 60_000)

  it('finds no speech in silence', async () => {
    const voice = await import('./index')
    const res = await voice.transcribe(new Float32Array(16000 * 5), 'base', '')
    expect(res).toMatchObject({ ok: true, text: '' })
  }, 60_000)
})
