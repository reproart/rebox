import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeOggOpus, toMono16k } from './voice-message'

describe('toMono16k', () => {
  it('averages channels and takes every third sample of 48 kHz as a mean', () => {
    const left = Float32Array.from([1, 1, 1, 0, 0, 0])
    const right = Float32Array.from([1, 1, 1, 0, 0, 0])
    expect(Array.from(toMono16k([left, right], 48000))).toEqual([1, 0])
    expect(Array.from(toMono16k([Float32Array.from([0, 2, 4])], 16000))).toEqual([0, 2, 4])
  })

  it('is empty for no audio', () => {
    expect(toMono16k([], 48000)).toHaveLength(0)
  })
})

describe('decodeOggOpus', () => {
  it('turns a voice recording into 16 kHz samples with the sound in them', async () => {
    const file = fs.readFileSync(path.join(__dirname, 'fixtures', 'tone.ogg'))
    const samples = await decodeOggOpus(new Uint8Array(file))
    // one second of a 440 Hz tone
    expect(samples.length).toBeGreaterThan(15000)
    expect(samples.length).toBeLessThan(17000)
    const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
    expect(peak).toBeGreaterThan(0.1)
  })

  it('refuses what is not Ogg/Opus', async () => {
    await expect(decodeOggOpus(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).rejects.toThrow()
  })
})
