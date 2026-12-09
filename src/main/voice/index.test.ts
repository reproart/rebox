// @vitest-environment node
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm, truncate, writeFile } from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { VOICE_MODELS, VOICE_VAD_FILE } from '../../shared/voice'

const home = vi.hoisted(() => ({ dir: '' }))
const fake = vi.hoisted(() => ({
  /** what the fake detector reports for a recording: pieces of speech */
  pieces: [] as number[][],
  texts: [] as string[],
  decoding: 0,
  maxParallel: 0,
  decodeMs: 0,
}))

vi.mock('electron', () => ({ app: { getPath: () => home.dir }, ipcMain: { handle: () => undefined } }))
vi.mock('sherpa-onnx-node', () => {
  class Vad {
    private queue: number[][] = []
    acceptWaveform() {}
    isEmpty() {
      return this.queue.length === 0
    }
    front() {
      return { start: 0, samples: new Float32Array(this.queue[0]) }
    }
    pop() {
      this.queue.shift()
    }
    flush() {
      this.queue = fake.pieces.map((p) => [...p])
    }
  }
  const OfflineRecognizer = {
    createAsync: async () => ({
      createStream: () => ({ acceptWaveform: () => undefined, setOption: () => undefined }),
      decodeAsync: async () => {
        fake.decoding++
        fake.maxParallel = Math.max(fake.maxParallel, fake.decoding)
        await new Promise((r) => setTimeout(r, fake.decodeMs))
        fake.decoding--
      },
      getResult: () => ({ text: fake.texts.shift() ?? '' }),
    }),
  }
  // a CommonJS package: the module object has a default export holding the API
  return { default: { Vad, OfflineRecognizer }, Vad, OfflineRecognizer }
})

const voice = await import('./index')

beforeEach(async () => {
  home.dir = await mkdtemp(path.join(os.tmpdir(), 'rebox-voice-'))
  Object.assign(fake, { pieces: [], texts: [], decoding: 0, maxParallel: 0, decodeMs: 0 })
})
afterEach(async () => {
  await rm(home.dir, { recursive: true, force: true })
})

/** model files of the right sizes (sparse: nothing is written) */
async function installFake(id: 'base' | 'small' = 'base') {
  const root = path.join(home.dir, 'models', 'voice')
  for (const [dir, files] of [
    [path.join(root, `whisper-${id}`), VOICE_MODELS[id].files],
    [path.join(root, 'silero-vad'), [VOICE_VAD_FILE]],
  ] as const) {
    await mkdir(dir, { recursive: true })
    for (const f of files) {
      await writeFile(path.join(dir, f.name), '')
      await truncate(path.join(dir, f.name), f.bytes)
    }
  }
}

const audio = (seconds: number) => new Float32Array(16000 * seconds)

describe('status', () => {
  it('is not installed until every file of the model and the VAD is there with its size', async () => {
    expect((await voice.getStatus('base')).state).toBe('not-installed')
    await installFake('base')
    expect((await voice.getStatus('base')).state).toBe('installed')
    expect((await voice.getStatus('small')).state).toBe('not-installed')
    await voice.deleteModel('base')
    expect((await voice.getStatus('base')).state).toBe('not-installed')
  })
})

describe('transcribe', () => {
  it('asks for the model when it is not installed', async () => {
    const res = await voice.transcribe(audio(2), 'base', '')
    expect(res).toMatchObject({ ok: false, code: 'not-installed' })
  })

  it('refuses a recording longer than the limit', async () => {
    await installFake()
    const res = await voice.transcribe(audio(10 * 60 + 30), 'base', '')
    expect(res).toMatchObject({ ok: false, code: 'too-long' })
  })

  it('gives nothing for a recording without speech', async () => {
    await installFake()
    fake.pieces = []
    expect(await voice.transcribe(audio(3), 'base', '')).toMatchObject({ ok: true, text: '' })
  })

  it('joins the text of the pieces in order and skips empty ones', async () => {
    await installFake()
    fake.pieces = [[0.1], [0.2], [0.3]]
    fake.texts = ['Привет,', '', 'как дела?']
    const res = await voice.transcribe(audio(5), 'base', 'ru')
    expect(res).toMatchObject({ ok: true, text: 'Привет, как дела?' })
  })

  it('accepts the samples as a typed array of another kind or a buffer', async () => {
    await installFake()
    fake.pieces = [[0.1]]
    fake.texts = ['one']
    const bytes = new Uint8Array(audio(1).buffer)
    expect(await voice.transcribe(bytes, 'base', '')).toMatchObject({ ok: true, text: 'one' })
    expect(await voice.transcribe('not audio', 'base', '')).toMatchObject({ ok: false })
  })

  it('recognizes one recording at a time', async () => {
    await installFake()
    fake.decodeMs = 30
    fake.pieces = [[0.1], [0.2]]
    fake.texts = ['a', 'b', 'c', 'd']
    const [one, two] = await Promise.all([
      voice.transcribe(audio(2), 'base', ''),
      voice.transcribe(audio(2), 'base', ''),
    ])
    expect(one).toMatchObject({ ok: true })
    expect(two).toMatchObject({ ok: true })
    expect(fake.maxParallel).toBe(1)
  })
})

describe('downloadFile', () => {
  let server: http.Server
  let base = ''
  const body = Buffer.from('a small file standing in for a model')
  beforeAll(async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-length': body.length })
      res.end(body)
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => new Promise<void>((r) => server.close(() => r())))

  const sha = createHash('sha256').update(new Uint8Array(body)).digest('hex')

  it('keeps a file that matches its checksum and counts the bytes', async () => {
    const dir = await mkdtemp(path.join(home.dir, 'dl-'))
    let got = 0
    await voice.downloadFile(
      { name: 'ok.bin', url: `${base}/ok`, sha256: sha, bytes: body.length },
      dir,
      new AbortController().signal,
      (n) => {
        got += n
      }
    )
    expect(got).toBe(body.length)
    expect(await readdir(dir)).toEqual(['ok.bin'])
  })

  it('throws and leaves nothing behind when the checksum is wrong', async () => {
    const dir = await mkdtemp(path.join(home.dir, 'dl-'))
    await expect(
      voice.downloadFile(
        { name: 'bad.bin', url: `${base}/bad`, sha256: '0'.repeat(64), bytes: body.length },
        dir,
        new AbortController().signal,
        () => undefined
      )
    ).rejects.toThrow(/checksum mismatch/)
    expect(await readdir(dir)).toEqual([])
  })
})
