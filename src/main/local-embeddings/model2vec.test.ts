import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() } }))
vi.mock('../store-node', () => ({ getSettings: () => ({}) }))

const { cosine, float16ToFloat32, float32ToFloat16, spPrefix, StaticModel } = await import('./model2vec')
const { convertSafetensorsToF16, extractVocab } = await import('./index')

/** Concatenates into a plain Uint8Array: the pinned @types/node 20 Buffer doesn't type-check as one on TS 5.9 */
function bytes(...parts: Buffer[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

describe('spPrefix', () => {
  it('collapses whitespace into ▁ like sentencepiece', () => {
    expect(spPrefix('hello world')).toBe('▁hello▁world')
    expect(spPrefix('  hello  \t\n world  ')).toBe('▁hello▁world▁')
    expect(spPrefix('дневник памяти')).toBe('▁дневник▁памяти')
    expect(spPrefix('')).toBe('')
    expect(spPrefix('a﻿b')).toBe('▁a﻿b') // Go does not treat U+FEFF as space
  })
})

describe('float16', () => {
  it('round-trips representable values and rounds to nearest even', () => {
    for (const v of [0, 1, -1, 0.5, 2, 65504, -65504, 0.000061035156]) {
      expect(float16ToFloat32(float32ToFloat16(v))).toBe(Math.fround(v))
    }
    expect(float32ToFloat16(1e6)).toBe(0x7c00) // overflow → +Inf
    expect(float16ToFloat32(float32ToFloat16(0.1))).toBeCloseTo(0.1, 3)
    expect(float32ToFloat16(1 + 2 ** -11)).toBe(float32ToFloat16(1)) // tie → even
  })
})

function tinyModel(dtype: 'f16' | 'f32') {
  const vocab = new Map([
    ['▁hello', 0],
    ['▁hel', 1],
    ['lo', 2],
    ['▁world', 3],
  ])
  const dim = 2
  const rows = [
    [1, 0],
    [0, 1],
    [0, 1],
    [1, 1],
  ]
  const head = Buffer.alloc(16)
  head.set([0x4d, 0x32, 0x56, 0x00, 1, dtype === 'f16' ? 1 : 0, 0, 0])
  head.writeUInt32LE(rows.length, 8)
  head.writeUInt32LE(dim, 12)
  const body = Buffer.alloc(rows.length * dim * (dtype === 'f16' ? 2 : 4))
  rows.flat().forEach((v, i) => {
    if (dtype === 'f16') body.writeUInt16LE(float32ToFloat16(v), i * 2)
    else body.writeFloatLE(v, i * 4)
  })
  return StaticModel.fromBuffers(vocab, Buffer.from(bytes(head, body).buffer))
}

describe('StaticModel', () => {
  it('tokenizes greedily by longest match and skips unknown characters', () => {
    const m = tinyModel('f16')
    expect(m.tokenize('▁hello')).toEqual([0])
    expect(m.tokenize('▁hellx')).toEqual([1]) // "▁hel", then "l" and "x" unknown
    expect(m.tokenize('▁hello▁world')).toEqual([0, 3])
  })

  it('mean-pools and normalizes; f16 and f32 files agree', () => {
    for (const dtype of ['f16', 'f32'] as const) {
      const v = tinyModel(dtype).encode('hello world') // [1,0] + [1,1] → [1, 0.5] / norm
      expect(v[0]).toBeCloseTo(2 / Math.sqrt(5), 6)
      expect(v[1]).toBeCloseTo(1 / Math.sqrt(5), 6)
    }
    expect(Array.from(tinyModel('f16').encode('???'))).toEqual([0, 0])
    expect(cosine([1, 0], [0, 1])).toBe(0)
  })

  it('rejects a vocabulary that does not match the matrix', () => {
    const data = Buffer.alloc(16)
    data.set([0x4d, 0x32, 0x56, 0x00, 1, 1, 0, 0])
    data.writeUInt32LE(5, 8)
    data.writeUInt32LE(2, 12)
    expect(() => StaticModel.fromBuffers(new Map([['a', 0]]), data)).toThrow(/vocab size mismatch/)
  })
})

describe('model download conversion', () => {
  it('extracts Unigram and WordPiece vocabularies', () => {
    expect(
      extractVocab(
        JSON.stringify({
          model: {
            vocab: [
              ['▁a', -1],
              ['b', -2],
            ],
          },
        })
      )
    ).toEqual({ '▁a': 0, b: 1 })
    expect(extractVocab(JSON.stringify({ model: { vocab: { a: 0, b: 1 } } }))).toEqual({ a: 0, b: 1 })
    expect(() => extractVocab('{}')).toThrow()
  })

  it('converts the safetensors F32 matrix into a loadable f16 embeddings.bin', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'm2v-'))
    try {
      const rows = 3
      const dim = 2
      const values = [0.5, -0.25, 1, 0, -1, 0.125]
      const header = Buffer.from(
        JSON.stringify({ embeddings: { dtype: 'F32', shape: [rows, dim], data_offsets: [0, rows * dim * 4] } })
      )
      const len = Buffer.alloc(8)
      len.writeBigUInt64LE(BigInt(header.length))
      const data = Buffer.alloc(rows * dim * 4)
      values.forEach((v, i) => data.writeFloatLE(v, i * 4))
      await writeFile(path.join(dir, 'model.safetensors'), bytes(len, header, data))
      await convertSafetensorsToF16(path.join(dir, 'model.safetensors'), path.join(dir, 'embeddings.bin'), rows)
      const out = await readFile(path.join(dir, 'embeddings.bin'))
      expect(out.length).toBe(16 + rows * dim * 2)
      const model = StaticModel.fromBuffers(
        new Map([
          ['▁a', 0],
          ['▁b', 1],
          ['▁c', 2],
        ]),
        out
      )
      expect(model.dim).toBe(2)
      const v = model.encode('a')
      expect(v[0]).toBeCloseTo(0.5 / Math.hypot(0.5, 0.25), 3)
      await expect(
        convertSafetensorsToF16(path.join(dir, 'model.safetensors'), path.join(dir, 'x.bin'), rows + 1)
      ).rejects.toThrow(/rows/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('verifyDownload', () => {
  it('accepts the expected file and rejects anything else', async () => {
    const { verifyDownload } = await import('./index')
    const file = path.join(os.tmpdir(), `rebox-sha-${process.pid}.bin`)
    await writeFile(file, 'hello')
    const sha = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'
    await expect(verifyDownload(file, sha)).resolves.toBeUndefined()
    await expect(verifyDownload(file, sha.replace('2', '3'))).rejects.toThrow(/checksum mismatch/)
    await rm(file)
  })
})
