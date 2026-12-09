// sherpa-onnx-node ships no typings: the few calls Rebox uses (src/main/voice/index.ts)
declare module 'sherpa-onnx-node' {
  interface Stream {
    acceptWaveform(wave: { sampleRate: number; samples: Float32Array }): void
    setOption(key: string, value: string): void
  }
  interface Recognizer {
    createStream(): Stream
    decodeAsync(stream: Stream): Promise<void>
    getResult(stream: Stream): { text: string; lang?: string }
  }
  interface SpeechSegment {
    start: number
    samples: Float32Array
  }
  interface Vad {
    acceptWaveform(samples: Float32Array): void
    isEmpty(): boolean
    front(enableExternalBuffer?: boolean): SpeechSegment
    pop(): void
    flush(): void
  }
  export const OfflineRecognizer: {
    createAsync(config: unknown): Promise<Recognizer>
  }
  export const Vad: new (config: unknown, bufferSizeInSeconds: number) => Vad
}
