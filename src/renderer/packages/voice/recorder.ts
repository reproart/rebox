import { VOICE_MAX_SECONDS, VOICE_SAMPLE_RATE } from '@shared/voice'

/**
 * Records the microphone as 16 kHz mono samples, the form the speech model takes: no MediaRecorder, no
 * audio file, nothing to convert. The audio context itself runs at 16 kHz, so the browser resamples.
 * A worklet (off the page's thread) hands the samples over in blocks, with their loudness for the meter.
 */

const WORKLET = `
class Recorder extends AudioWorkletProcessor {
  constructor() {
    super()
    this.size = 2048
    this.buffer = new Float32Array(this.size)
    this.filled = 0
    this.port.onmessage = (event) => {
      if (event.data === 'flush') {
        this.send(this.filled)
        this.port.postMessage({ flushed: true })
      }
    }
  }
  send(n) {
    if (n === 0) return
    let sum = 0
    for (let i = 0; i < n; i++) sum += this.buffer[i] * this.buffer[i]
    this.port.postMessage({ samples: this.buffer.slice(0, n), rms: Math.sqrt(sum / n) })
    this.filled = 0
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (!channel) return true
    for (let i = 0; i < channel.length; i++) {
      this.buffer[this.filled++] = channel[i]
      if (this.filled === this.size) this.send(this.size)
    }
    return true
  }
}
registerProcessor('rebox-recorder', Recorder)
`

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
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
      try {
        await context.audioWorklet.addModule(url)
      } finally {
        URL.revokeObjectURL(url)
      }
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
