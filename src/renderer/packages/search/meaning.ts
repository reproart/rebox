/**
 * The search by meaning, beside the search by the words (see index.ts): texts that say the thing in other words. They
 * are compared in the main process with the local embedding model.
 */
import platform from '@/platform'
import type { SearchItem } from './index'

export interface MeaningHit {
  item: SearchItem
  /** the part of the text that is close to the query */
  passage: string
  similarity: number
}

/** The same bar as for the knowledge base and the notes: below it two texts are not about the same thing */
const THRESHOLD = 0.35
/**
 * Where no words were found a weaker likeness is better than an empty list, which the reader judges at a glance. On
 * the local model what is meant is often at 0.30-0.35, what is not mostly below 0.30.
 */
const THRESHOLD_ALONE = 0.3
const PASSAGE_CHARS = 800
/** Shorter than this a piece says too little to be compared */
const MIN_CHARS = 15
const BATCH = 2000

/** A text cut at blank lines into pieces of a size that can be compared and shown */
export function passagesOf(text: string): string[] {
  const out: string[] = []
  let current = ''
  const flush = () => {
    if (current.trim().length >= MIN_CHARS) out.push(current.trim())
    current = ''
  }
  for (const paragraph of text.split(/\n\s*\n/)) {
    if (current && current.length + paragraph.length > PASSAGE_CHARS) flush()
    current = current ? `${current}\n\n${paragraph}` : paragraph
    while (current.length > PASSAGE_CHARS) {
      const line = current.lastIndexOf('\n', PASSAGE_CHARS)
      const space = current.lastIndexOf(' ', PASSAGE_CHARS)
      const cut = line > PASSAGE_CHARS / 2 ? line : space > PASSAGE_CHARS / 2 ? space : PASSAGE_CHARS
      const rest = current.slice(cut)
      current = current.slice(0, cut)
      flush()
      current = rest.trimStart()
    }
  }
  flush()
  return out
}

/** The closest of `items`; null when the model is not there. `stale`: another search began, or the window was closed */
export async function searchByMeaning(
  words: string,
  items: SearchItem[],
  options: {
    stale: () => boolean
    limit?: number
    /** nothing was found by the words */
    alone?: boolean
  }
): Promise<MeaningHit[] | null> {
  if (platform.type !== 'desktop' || words.trim().length < 3) return []
  const parts: Omit<MeaningHit, 'similarity'>[] = []
  for (const item of items) for (const passage of passagesOf(item.text)) parts.push({ item, passage })
  const hits: MeaningHit[] = []
  const bar = options.alone ? THRESHOLD_ALONE : THRESHOLD
  // an empty first part asks whether there is a model
  for (let from = 0; from === 0 || from < parts.length; from += BATCH) {
    const part = parts.slice(from, from + BATCH)
    const scores = (await window.electronAPI.invoke(
      'local-embeddings:score',
      words,
      part.map((p) => p.passage)
    )) as number[] | null
    if (options.stale()) return []
    if (!scores) return null
    part.forEach((p, i) => {
      if (scores[i] >= bar) hits.push({ ...p, similarity: scores[i] })
    })
  }
  // the closest passage of each, and the same words copied to another chat once
  const seen = new Set<string>()
  const texts = new Set<string>()
  return hits
    .sort((a, b) => b.similarity - a.similarity)
    .filter(({ item, passage }) => {
      if (seen.has(item.key) || texts.has(passage)) return false
      seen.add(item.key)
      texts.add(passage)
      return true
    })
    .slice(0, options.limit ?? 10)
}
