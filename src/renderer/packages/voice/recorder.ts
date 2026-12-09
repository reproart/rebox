import { VOICE_MAX_SECONDS, VOICE_SAMPLE_RATE } from '@shared/voice'
// the worklet is a file of the app (the page's policy lets only the app's own scripts run), not a blob
import workletUrl from './recorder.worklet.js?url&no-inline'

/**
 * Records the microphone as 16 kHz mono samples, the form the speech model takes: no MediaRecorder, no
 * audio file, nothing to convert. The audio context itself runs at 16 kHz, so the browser resamples.
 * A worklet (off the page's thread) hands the samples over in blocks, with their loudness for the meter.
 */

export class MicrophoneError extends Error {
  constructor(
    readonly reason: 'denied' | 'no-device' | 'other',
    message: string
  ) {
    super(message)
  }
}

export interface RecorderCallbacks {
  /** loudness 0..1 of the last block, for a meter */
  onLevel?: (level: number) => void
  /** the recording reached the limit (VOICE_MAX_SECONDS); stop() still returns it */
  onLimit?: () => void
}

export class VoiceRecorder {
  private chunks: Float32Array[] = []
  private samples = 0
  private limitReported = false
  private closed = false

  private constructor(
    private readonly stream: MediaStream,
    private readonly context: AudioContext,
    private readonly node: AudioWorkletNode,
    private readonly callbacks: RecorderCallbacks
  ) {
    node.port.onmessage = (event: MessageEvent<{ samples?: Float32Array; rms?: number }>) => {
      const { samples, rms } = event.data
      if (!samples || this.closed) return
      this.chunks.push(samples)
      this.samples += samples.length
      this.callbacks.onLevel?.(Math.min(1, (rms ?? 0) * 4))
      if (!this.limitReported && this.samples >= VOICE_MAX_SECONDS * VOICE_SAMPLE_RATE) {
        this.limitReported = true
        this.callbacks.onLimit?.()
      }
    }
  }

  static async start(callbacks: RecorderCallbacks = {}): Promise<VoiceRecorder> {
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
    } catch (e) {
      const name = (e as DOMException)?.name
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        throw new MicrophoneError('denied', 'The microphone is not allowed.')
      }
      if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        throw new MicrophoneError('no-device', 'No microphone was found.')
      }
      throw new MicrophoneError('other', (e as Error)?.message || String(e))
    }
    try {
      const context = new AudioContext({ sampleRate: VOICE_SAMPLE_RATE })
      await context.audioWorklet.addModule(workletUrl)
      const node = new AudioWorkletNode(context, 'rebox-recorder', { numberOfOutputs: 0 })
      context.createMediaStreamSource(stream).connect(node)
      await context.resume()
      return new VoiceRecorder(stream, context, node, callbacks)
    } catch (e) {
      for (const track of stream.getTracks()) track.stop()
      throw new MicrophoneError('other', (e as Error)?.message || String(e))
    }
  }

  get seconds(): number {
    return this.samples / VOICE_SAMPLE_RATE
  }

  private async close() {
    this.closed = true
    for (const track of this.stream.getTracks()) track.stop()
    this.node.disconnect()
    await this.context.close().catch(() => undefined)
  }

  /** Ends the recording and returns everything that was said, as one array */
  async stop(): Promise<Float32Array> {
    // the last block, not yet full, is asked for before the end
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 500)
      const previous = this.node.port.onmessage
      this.node.port.onmessage = (event: MessageEvent) => {
        if (event.data?.flushed) {
          clearTimeout(timer)
          resolve()
        } else previous?.call(this.node.port, event)
      }
      this.node.port.postMessage('flush')
    })
    await this.close()
    const out = new Float32Array(this.samples)
    let at = 0
    for (const chunk of this.chunks) {
      out.set(chunk, at)
      at += chunk.length
    }
    this.chunks = []
    return out
  }

  /** Ends the recording and drops it */
  async cancel() {
    await this.close()
    this.chunks = []
    this.samples = 0
  }
}
