/**
 * Which notes are about the same thing. A note is one vector, the mean of its parts; how close two notes are says
 * little by itself, as some are close to everything (diaries, notes of two lines) and notes in one language are closer
 * to each other than to those in another. So a pair is compared with what is usual around each of the two, and the rare
 * words they share count as well. Hermes compares with the average note of the library: in one of two languages that
 * took nearly everything of the smaller one for alike.
 */

/** Below this two notes are not about the same thing, whatever is around them */
const MIN_COSINE = 0.3
/** How much closer than usual a pair must be, the shared words added */
const MIN_GAIN = 0.1
/** What is usual for a note: its likeness to the neighbours at these places (the nearest ones may be its own subject) */
const USUAL_FROM = 5
const USUAL_TO = 20
/** In a handful of notes nothing is usual yet: only a clear likeness counts */
const FEW_NOTES = 12
const MIN_COSINE_FEW = 0.45
const MAX_CANDIDATES = 60

export interface Comparable {
  /** unit length */
  vec: Float32Array
  /** the words of the note with how many times each is there */
  words: () => Map<string, number>
}

const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

/** The mean of the vectors, of unit length */
export function meanVector(vectors: Float32Array[]): Float32Array {
  const mean = new Float32Array(vectors[0]?.length ?? 0)
  for (const v of vectors) for (let i = 0; i < mean.length; i++) mean[i] += v[i]
  const norm = Math.sqrt(dot(mean, mean))
  return norm ? mean.map((x) => x / norm) : mean
}

/** What a note is usually like to the others (`usual` keeps it: the same library, the same answer) */
function usualOf<T extends Comparable>(note: T, all: T[], usual: Map<T, number>): number {
  const known = usual.get(note)
  if (known !== undefined) return known
  const around = all
    .filter((other) => other !== note)
    .map((other) => dot(note.vec, other.vec))
    .sort((a, b) => b - a)
    .slice(USUAL_FROM, USUAL_TO)
  const value = around.reduce((sum, x) => sum + x, 0) / Math.max(1, around.length)
  usual.set(note, value)
  return value
}

/** The notes of `all` that are about the same thing as `own`, the closest first; mostly there are none */
export function alikeNotes<T extends Comparable>(
  own: T,
  all: T[],
  /** in how many notes a word stands */
  df: Map<string, number>,
  usual: Map<T, number>,
  limit: number
): T[] {
  const few = all.length < FEW_NOTES
  const close = all
    .filter((other) => other !== own)
    .map((note) => ({ note, cosine: dot(own.vec, note.vec) }))
    .filter((c) => c.cosine >= (few ? MIN_COSINE_FEW : MIN_COSINE))
    .sort((a, b) => b.cosine - a.cosine)
  if (few) return close.slice(0, limit).map((c) => c.note)

  /** the rare words weigh more; a word of this note alone still counts for its length */
  const weigh = (words: Map<string, number>) => {
    const out = new Map<string, number>()
    let sum = 0
    for (const [word, n] of words) {
      const w = (1 + Math.log(n)) * Math.log(all.length / Math.max(1, df.get(word) ?? 1))
      out.set(word, w)
      sum += w * w
    }
    return { words: out, norm: Math.sqrt(sum) || 1 }
  }
  const mine = weigh(own.words())
  const shared = (note: T) => {
    const its = weigh(note.words())
    let sum = 0
    for (const [word, w] of mine.words) sum += w * (its.words.get(word) ?? 0)
    return sum / (mine.norm * its.norm)
  }
  const here = usualOf(own, all, usual)
  return close
    .slice(0, MAX_CANDIDATES)
    .map(({ note, cosine }) => ({ note, gain: cosine - (here + usualOf(note, all, usual)) / 2 + shared(note) }))
    .filter((c) => c.gain >= MIN_GAIN)
    .sort((a, b) => b.gain - a.gain)
    .slice(0, limit)
    .map((c) => c.note)
}
