import { readFile } from 'node:fs/promises'
import path from 'node:path'

/**
 * model2vec static embeddings in pure TypeScript — no neural network, no provider:
 *
 *   encode(text) = sentencepiece-prefix(text) → greedy longest-match tokens
 *                  → lookup(token → vector) → mean pool → L2 normalize
 *
 * Port of go_proxy_min's internal/semantic (model.go, trie.go, spprefix.go) and the
 * same on-disk format, so a model folder prepared for the proxy works here as is:
 *   vocab.json      — {"token": rowIndex}
 *   embeddings.bin  — "M2V\0" v1 header (version, dtype 0=f32/1=f16, vocab, dim) + row-major matrix
 *                     (legacy: uint32 vocab, uint32 dim, raw f32)
 *
 * The matrix is kept as float16 (Uint16Array, ~256 MB for potion-multilingual-128M)
 * and widened per lookup through a 64K table, instead of the 512 MB a float32 copy takes.
 */

const MAGIC = [0x4d, 0x32, 0x56, 0x00] // "M2V\0"
const DTYPE_F32 = 0
const DTYPE_F16 = 1

export const VOCAB_FILE = 'vocab.json'
export const EMBEDDINGS_FILE = 'embeddings.bin'

let f16Table: Float32Array | null = null

/** All 65536 half-precision values as float32 (IEEE 754), built once. */
function getF16Table(): Float32Array {
  if (f16Table) return f16Table
  const table = new Float32Array(65536)
  for (let h = 0; h < 65536; h++) table[h] = float16ToFloat32(h)
  f16Table = table
  return table
}

export function float16ToFloat32(h: number): number {
  const sign = h & 0x8000 ? -1 : 1
  const exp = (h >> 10) & 0x1f
  const frac = h & 0x3ff
  if (exp === 0) return sign * 2 ** -14 * (frac / 1024)
  if (exp === 0x1f) return frac ? Number.NaN : sign * Number.POSITIVE_INFINITY
  return sign * 2 ** (exp - 15) * (1 + frac / 1024)
}

const convF32 = new Float32Array(1)
const convU32 = new Uint32Array(convF32.buffer)

/** Rounds to nearest even, like the proxy's float32to16. */
export function float32ToFloat16(value: number): number {
  convF32[0] = value
  return float32BitsToFloat16(convU32[0])
}

/** Same, from the raw IEEE 754 bits of a float32 (no allocation — used for bulk conversion). */
export function float32BitsToFloat16(bits: number): number {
  const sign = (bits >>> 16) & 0x8000
  const exp = (bits >>> 23) & 0xff
  let frac = bits & 0x7fffff
  if (exp === 0xff) return sign | 0x7c00 | (frac ? 0x200 : 0) // Inf / NaN
  const e = exp - 127 + 15
  if (e >= 0x1f) return sign | 0x7c00 // overflow → Inf
  if (e <= 0) {
    if (e < -10) return sign // underflow → ±0
    frac |= 0x800000
    const shift = 14 - e
    let half = frac >> shift
    const rem = frac & ((1 << shift) - 1)
    const mid = 1 << (shift - 1)
    if (rem > mid || (rem === mid && half & 1)) half++
    return sign | half
  }
  let half = (e << 10) | (frac >> 13)
  const rem = frac & 0x1fff
  if (rem > 0x1000 || (rem === 0x1000 && half & 1)) half++ // may carry into the exponent: still correct
  return sign | half
}

/** "hello  world" → "▁hello▁world": collapse whitespace runs into ▁, prepend ▁. */
export function spPrefix(text: string): string {
  if (!text) return ''
  const trimmed = text.replace(/^[ \t\n\r]+/, '')
  let out = '▁'
  let inSpace = false
  for (const ch of trimmed) {
    if (isGoSpace(ch)) {
      if (!inSpace) {
        out += '▁'
        inSpace = true
      }
    } else {
      out += ch
      inSpace = false
    }
  }
  return out
}

/** Go's unicode.IsSpace: JS \s minus U+FEFF, plus U+0085 — keeps tokens identical to the proxy. */
function isGoSpace(ch: string): boolean {
  return ch === '\u0085' || (ch !== '\ufeff' && /\s/u.test(ch))
}

export class StaticModel {
  readonly dim: number
  readonly vocabSize: number
  private readonly vocab: Map<string, number>
  /** longest token (in code points) for each first code point — bounds the greedy search */
  private readonly maxLenByFirst: Map<string, number>
  private readonly f16?: Uint16Array
  private readonly f32?: Float32Array

  private constructor(vocab: Map<string, number>, dim: number, matrix: { f16?: Uint16Array; f32?: Float32Array }) {
    this.vocab = vocab
    this.vocabSize = vocab.size
    this.dim = dim
    this.f16 = matrix.f16
    this.f32 = matrix.f32
    this.maxLenByFirst = new Map()
    for (const token of vocab.keys()) {
      const chars = Array.from(token)
      const first = chars[0]
      if (first === undefined) continue
      if ((this.maxLenByFirst.get(first) ?? 0) < chars.length) this.maxLenByFirst.set(first, chars.length)
    }
  }

  static async load(dir: string): Promise<StaticModel> {
    const vocabJson = JSON.parse(await readFile(path.join(dir, VOCAB_FILE), 'utf8')) as Record<string, number>
    const vocab = new Map(Object.entries(vocabJson))
    const data = await readFile(path.join(dir, EMBEDDINGS_FILE))
    return StaticModel.fromBuffers(vocab, data)
  }

  static fromBuffers(vocab: Map<string, number>, data: Buffer): StaticModel {
    if (data.length < 8) throw new Error(`embeddings file too small: ${data.length} bytes`)
    const isV1 = MAGIC.every((b, i) => data[i] === b)
    if (!isV1) {
      // legacy: uint32 vocab, uint32 dim, raw float32
      const storedVocab = data.readUInt32LE(0)
      const dim = data.readUInt32LE(4)
      checkVocab(storedVocab, vocab.size)
      const expected = 8 + storedVocab * dim * 4
      if (data.length !== expected)
        throw new Error(`embeddings size mismatch: expected ${expected}, got ${data.length}`)
      return new StaticModel(vocab, dim, { f32: copyFloat32(data, 8, storedVocab * dim) })
    }
    if (data.length < 16) throw new Error('v1 embeddings file too small')
    const version = data[4]
    const dtype = data[5]
    const storedVocab = data.readUInt32LE(8)
    const dim = data.readUInt32LE(12)
    if (version !== 1) throw new Error(`unsupported embeddings version ${version}`)
    checkVocab(storedVocab, vocab.size)
    if (dtype === DTYPE_F16) {
      const expected = 16 + storedVocab * dim * 2
      if (data.length !== expected)
        throw new Error(`f16 embeddings size mismatch: expected ${expected}, got ${data.length}`)
      return new StaticModel(vocab, dim, { f16: viewUint16(data, 16, storedVocab * dim) })
    }
    if (dtype === DTYPE_F32) {
      const expected = 16 + storedVocab * dim * 4
      if (data.length !== expected)
        throw new Error(`f32 embeddings size mismatch: expected ${expected}, got ${data.length}`)
      return new StaticModel(vocab, dim, { f32: copyFloat32(data, 16, storedVocab * dim) })
    }
    throw new Error(`unsupported embeddings dtype ${dtype} (0=f32, 1=f16)`)
  }

  /** Greedy longest-match tokenization over the vocabulary (same as the proxy's trie). */
  tokenize(text: string): number[] {
    const chars = Array.from(text)
    const ids: number[] = []
    let pos = 0
    while (pos < chars.length) {
      const maxLen = Math.min(this.maxLenByFirst.get(chars[pos]) ?? 0, chars.length - pos)
      let matched = 0
      for (let len = maxLen; len >= 1; len--) {
        const id = this.vocab.get(chars.slice(pos, pos + len).join(''))
        if (id !== undefined) {
          ids.push(id)
          matched = len
          break
        }
      }
      pos += matched || 1 // unknown character: skip it
    }
    return ids
  }

  /** Unit-length embedding; a zero vector when no token is known. */
  encode(text: string): Float32Array {
    const ids = this.tokenize(spPrefix(text))
    const sum = new Float32Array(this.dim)
    if (ids.length === 0) return sum
    const dim = this.dim
    if (this.f16) {
      const table = getF16Table()
      for (const id of ids) {
        const row = id * dim
        for (let j = 0; j < dim; j++) sum[j] += table[this.f16[row + j]]
      }
    } else if (this.f32) {
      for (const id of ids) {
        const row = id * dim
        for (let j = 0; j < dim; j++) sum[j] += this.f32[row + j]
      }
    }
    // mean pool then L2-normalize (the mean's scale cancels out, kept for parity)
    let norm = 0
    for (let j = 0; j < dim; j++) {
      sum[j] /= ids.length
      norm += sum[j] * sum[j]
    }
    norm = Math.sqrt(norm)
    if (norm > 0) for (let j = 0; j < dim; j++) sum[j] /= norm
    return sum
  }
}

function checkVocab(stored: number, actual: number) {
  if (stored !== actual) throw new Error(`vocab size mismatch: embeddings has ${stored}, vocab.json has ${actual}`)
}

// x64 and arm64 are little-endian, like the file: view the bytes in place when aligned,
// otherwise copy once (Buffer slices from a pool may be unaligned).
function viewUint16(data: Buffer, offset: number, count: number): Uint16Array {
  const start = data.byteOffset + offset
  if (start % 2 === 0) return new Uint16Array(data.buffer, start, count)
  const out = new Uint16Array(count)
  for (let i = 0; i < count; i++) out[i] = data.readUInt16LE(offset + i * 2)
  return out
}

function copyFloat32(data: Buffer, offset: number, count: number): Float32Array {
  const start = data.byteOffset + offset
  if (start % 4 === 0) return new Float32Array(data.buffer, start, count)
  const out = new Float32Array(count)
  for (let i = 0; i < count; i++) out[i] = data.readFloatLE(offset + i * 4)
  return out
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}
