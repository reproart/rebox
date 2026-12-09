// The recorder's audio worklet: runs on the audio thread and hands the microphone's samples to the page in
// blocks, with their loudness. A file of the app, not a blob: the page's Content-Security-Policy allows scripts
// of the app only (src/shared/csp.ts).
/* global AudioWorkletProcessor, registerProcessor */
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
