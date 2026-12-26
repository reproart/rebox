import type { Dirent } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { DEFAULT_COSINE_THRESHOLD, isInformative, RRF_K } from '../knowledge-base/hybrid-search'
import type { Encoder } from '../notes-semantic'

/**
 * The index behind the Docs MCP server (see docs-server.ts): notes and documentation split into
 * passages, ranked with BM25. Ported from the knowledge base of a model-training pilot, where it
 * put the passage that defines a setting first for every one of 237 questions (plain BM25: 39%).
 *
 * - Markdown is split at headings (code blocks stay whole), long sections at paragraphs; other text
 *   files at blank lines. Every passage keeps its file and heading trail.
 * - Words are lowercased; identifiers are also split into parts (MEM_FRACTION -> mem, fraction), and
 *   long words get a crude stem (the first 6 letters), enough for Russian and English endings.
 * - Words of the path and heading count FIELD times as much as body words.
 * - A passage whose heading or key lines define an identifier named in the query ranks higher, and
 *   so does one whose path has a folder or file name the query names.
 * - With the local embedding model the passages are compared by meaning too: the two rankings are fused by their ranks
 *   (RRF, as the knowledge base does), so a passage that shares no word with the query can be found. A passage that
 *   defines a name the query spells out stays ahead. Vectors are kept in memory and made again only for changed files.
 */

export const DOC_EXTENSIONS = new Set(['.md', '.markdown', '.txt', '.rst', '.adoc', '.org'])
const SKIP_DIRS = new Set(['node_modules', '__pycache__', 'venv', 'dist', 'build', 'target', 'out'])
export const MAX_FILES = 5000
export const MAX_FILE_BYTES = 2 * 1024 * 1024
const MAX_CHARS = 1500
/** How many passages of each ranking are fused, as a multiple of the number asked for */
const CANDIDATES = 8
/** Making vectors lets other work run after this many passages */
const YIELD_EVERY = 100
const WORD = /[0-9A-Za-zА-Яа-яЁё_.-]+/g

export interface Passage {
  /** path as shown: from the name of the shared folder, e.g. notes/projects/plan.md */
  path: string
  /** heading trail, "A > B" (empty for plain text) */
  title: string
  text: string
  /** identifiers the passage defines (heading words, KEY= lines), lowercased */
  defines: string[]
}

export type Hit = Passage & {
  /** the BM25 score of the words; 0 when only the meaning matched */
  score: number
  by: 'words' | 'meaning' | 'both'
  /** cosine to the query, when the meaning matched */
  similarity?: number
}

/** The vectors of the query and of every passage, in the order of the passages */
export interface Meaning {
  query: Float32Array
  passages: Float32Array[]
}

const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

export function words(text: string): string[] {
  const out: string[] = []
  for (const raw of text.toLowerCase().match(WORD) ?? []) {
    const w = raw.replace(/^[.\-_]+|[.\-_]+$/g, '')
    if (!w) continue
    out.push(w)
    const parts = w.split(/[_.-]/).filter(Boolean)
    if (parts.length > 1) out.push(...parts)
    for (const p of parts) {
      if (/^\d+$/.test(p)) continue
      // Russian endings: "памяти", "памяти", "память" share the first 5 letters; English: first 6 of long words
      if (/^[а-яё]+$/.test(p)) {
        if (p.length > 5) out.push(`${p.slice(0, 5)}~`)
      } else if (p.length > 7) out.push(`${p.slice(0, 6)}~`)
    }
  }
  return out
}

const TABLE_ROW = /^\s*\|.*\|\s*$/
const TABLE_SEPARATOR = /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/

/** A long Markdown table is cut by rows, and every piece starts with the header: a row alone says little. */
function splitTable(body: string): string[] | null {
  const lines = body.split('\n')
  if (lines.length < 4 || !lines.every((l) => TABLE_ROW.test(l)) || !TABLE_SEPARATOR.test(lines[1])) return null
  const lead = lines.slice(0, 2).join('\n')
  const pieces: string[] = []
  let cur: string[] = []
  let size = lead.length
  for (const row of lines.slice(2)) {
    if (cur.length && size + row.length + 1 > MAX_CHARS) {
      pieces.push([lead, ...cur].join('\n'))
      cur = []
      size = lead.length
    }
    cur.push(row)
    size += row.length + 1
  }
  if (cur.length) pieces.push([lead, ...cur].join('\n'))
  return pieces
}

function splitLong(body: string): string[] {
  if (body.length <= MAX_CHARS) return [body]
  const table = splitTable(body)
  if (table) return table
  const pieces: string[] = []
  let cur = ''
  for (const para of body.split(/\n\s*\n/)) {
    if (cur && cur.length + para.length > MAX_CHARS) {
      pieces.push(cur)
      cur = ''
    }
    cur = cur ? `${cur}\n\n${para}` : para
    while (cur.length > MAX_CHARS * 2) {
      // one huge paragraph (a table, a log): cut at lines
      let cut = cur.lastIndexOf('\n', MAX_CHARS)
      if (cut <= 0) cut = MAX_CHARS
      pieces.push(cur.slice(0, cut))
      cur = cur.slice(cut).replace(/^\n+/, '')
    }
  }
  if (cur) pieces.push(cur)
  return pieces
}

const FENCE = /^\s*(```|~~~)/
const HEADING = /^(#{1,6})\s+(.*)/
const KEY_LINE = /^\s*(?:export\s+)?([A-Za-z_][\w.-]{2,})\s*[=:]/

function isIdentifierLike(word: string): boolean {
  return /[_.\-\d]/.test(word) || /^[A-Z]{3,}$/.test(word) || /[a-z][A-Z]/.test(word)
}

function definesOf(title: string, body: string): string[] {
  const names = new Set<string>()
  for (const w of title.match(WORD) ?? []) {
    if (isIdentifierLike(w)) names.add(w.toLowerCase().replace(/^[.\-_]+|[.\-_]+$/g, ''))
  }
  for (const line of body.split('\n', 40)) {
    const m = KEY_LINE.exec(line)
    if (m && isIdentifierLike(m[1])) names.add(m[1].toLowerCase())
  }
  return [...names]
}

export function chunkMarkdown(text: string): { title: string; body: string }[] {
  const out: { title: string; body: string }[] = []
  let trail: string[] = []
  let buf: string[] = []
  const flush = () => {
    const body = buf.join('\n').trim()
    if (body) for (const piece of splitLong(body)) out.push({ title: trail.join(' > '), body: piece })
    buf = []
  }
  let fence = false
  for (const line of text.split(/\r?\n/)) {
    if (FENCE.test(line)) fence = !fence
    const m = fence ? null : HEADING.exec(line)
    if (m) {
      flush()
      trail = [...trail.slice(0, m[1].length - 1), m[2].trim()]
      continue
    }
    buf.push(line)
  }
  flush()
  return out
}

export function chunkPlain(text: string): { title: string; body: string }[] {
  const out: { title: string; body: string }[] = []
  for (const block of text.split(/\n\s*\n/)) {
    const body = block.trim()
    if (body) for (const piece of splitLong(body)) out.push({ title: '', body: piece })
  }
  return out
}

/** Files under the roots that the index takes, without following links out of them. */
export async function listDocFiles(roots: string[]): Promise<string[]> {
  const files: string[] = []
  const walk = async (dir: string): Promise<void> => {
    let entries: Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const e of entries) {
      if (files.length >= MAX_FILES) return
      const full = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (!e.name.startsWith('.') && !SKIP_DIRS.has(e.name)) await walk(full)
      } else if (e.isFile() && DOC_EXTENSIONS.has(path.extname(e.name).toLowerCase())) {
        files.push(full)
      }
    }
  }
  for (const root of roots) await walk(root)
  return files
}

export class DocsIndex {
  static readonly DEFINE_BOOST = 1.0
  static readonly PLACE_BOOST = 0.3
  static readonly FIELD = 4

  passages: Passage[] = []
  /** shown path -> file on disk */
  files = new Map<string, string>()
  private tf: Map<string, number>[] = []
  private len: number[] = []
  private avg = 1
  private idf = new Map<string, number>()
  private knobs = new Map<string, Set<number>>()
  private places = new Map<string, Set<number>>()

  constructor(passages: Passage[], files: Map<string, string>) {
    this.passages = passages
    this.files = files
    const n = passages.length
    const df = new Map<string, number>()
    passages.forEach((p, i) => {
      const tf = new Map<string, number>()
      for (const w of words(p.text)) tf.set(w, (tf.get(w) ?? 0) + 1)
      for (const w of words(`${p.path} ${p.title}`)) tf.set(w, (tf.get(w) ?? 0) + DocsIndex.FIELD)
      this.tf.push(tf)
      for (const w of tf.keys()) df.set(w, (df.get(w) ?? 0) + 1)
      for (const name of p.defines) add(this.knobs, name, i)
      for (const part of p.path.replace(/\.[^./]+$/, '').split('/')) add(this.places, part.toLowerCase(), i)
    })
    this.len = this.tf.map((t) => [...t.values()].reduce((a, b) => a + b, 0))
    this.avg = this.len.reduce((a, b) => a + b, 0) / Math.max(1, n)
    for (const [w, d] of df) this.idf.set(w, Math.log(1 + (n - d + 0.5) / (d + 0.5)))
    // a folder in nearly every path says nothing about where to look
    for (const [part, ids] of [...this.places]) if (ids.size >= n / 4) this.places.delete(part)
  }

  search(query: string, k = 5, pathPart?: string, meaning?: Meaning, k1 = 1.4, b = 0.75): Hit[] {
    const q = new Map<string, number>()
    // beside the meaning, the words that say nothing by themselves ("как", "the") would only push their own noise up
    for (const w of words(query)) if (!meaning || isInformative(w)) q.set(w, (q.get(w) ?? 0) + 1)
    const knobHits = new Set<number>()
    const placeHits = new Set<number>()
    for (const w of q.keys()) {
      for (const i of this.knobs.get(w) ?? []) knobHits.add(i)
      for (const i of this.places.get(w) ?? []) placeHits.add(i)
    }
    const within = (i: number) => !pathPart || this.passages[i].path.toLowerCase().includes(pathPart.toLowerCase())
    const scored: { s: number; i: number }[] = []
    this.tf.forEach((tf, i) => {
      if (!within(i)) return
      let s = 0
      for (const [w, qn] of q) {
        const f = tf.get(w)
        if (f)
          s +=
            (((this.idf.get(w) ?? 0) * f * (k1 + 1)) / (f + k1 * (1 - b + (b * this.len[i]) / this.avg))) *
            Math.min(qn, 2)
      }
      if (s > 0) {
        s *= (1 + (knobHits.has(i) ? DocsIndex.DEFINE_BOOST : 0)) * (1 + (placeHits.has(i) ? DocsIndex.PLACE_BOOST : 0))
        scored.push({ s, i })
      }
    })
    scored.sort((a, b2) => b2.s - a.s || a.i - b2.i)
    const hit = (i: number, s: number, cosine?: number): Hit => ({
      ...this.passages[i],
      score: Math.round(s * 100) / 100,
      by: cosine === undefined ? 'words' : s > 0 ? 'both' : 'meaning',
      ...(cosine === undefined ? {} : { similarity: Math.round(cosine * 100) / 100 }),
    })
    if (!meaning) return scored.slice(0, k).map(({ s, i }) => hit(i, s))

    const near: { cosine: number; i: number }[] = []
    meaning.passages.forEach((vec, i) => {
      if (!within(i)) return
      const cosine = dot(meaning.query, vec)
      if (cosine >= DEFAULT_COSINE_THRESHOLD) near.push({ cosine, i })
    })
    near.sort((a, b2) => b2.cosine - a.cosine || a.i - b2.i)

    const found = new Map<number, { rank: number; s: number; cosine?: number }>()
    scored.slice(0, k * CANDIDATES).forEach(({ s, i }, r) => {
      // what defines a name the query spells out stays ahead of what is merely alike
      found.set(i, { rank: 1 / (RRF_K + r + 1) + (knobHits.has(i) ? 1 : 0), s })
    })
    near.slice(0, k * CANDIDATES).forEach(({ cosine, i }, r) => {
      const known = found.get(i) ?? { rank: 0, s: 0 }
      found.set(i, { ...known, rank: known.rank + 1 / (RRF_K + r + 1), cosine })
    })
    return [...found]
      .sort(([i, a], [j, b2]) => b2.rank - a.rank || i - j)
      .slice(0, k)
      .map(([i, f]) => hit(i, f.s, f.cosine))
  }
}

function add(map: Map<string, Set<number>>, key: string, i: number) {
  const set = map.get(key) ?? new Set<number>()
  set.add(i)
  map.set(key, set)
}

/** A file's path as hits show it: from the name of the shared folder it is in. */
export function shownPath(file: string, roots: string[]): string {
  for (const r of roots) {
    const rel = path.relative(r, file)
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel))
      return path.join(path.basename(r), rel).split(path.sep).join('/')
  }
  return file.split(path.sep).join('/')
}

interface CachedFile {
  mtimeMs: number
  size: number
  passages: Passage[]
}

/** Keeps the index current: files are re-read only when their time or size changed. */
export class DocsLibrary {
  private cache = new Map<string, CachedFile>()
  private index: DocsIndex | null = null
  private signature = ''
  private checkedAt = 0
  private pending: Promise<DocsIndex> | null = null
  /** by the passage itself: a file that is read again has new passages, and new vectors are made for those */
  private vectors = new WeakMap<Passage, Float32Array>()

  constructor(
    private readonly roots: string[],
    private readonly recheckMs = 3000
  ) {}

  /** The query and the passages of the index as vectors; those not made yet are made now */
  async meaning(index: DocsIndex, query: string, encode: Encoder): Promise<Meaning> {
    const passages: Float32Array[] = []
    let made = 0
    for (const p of index.passages) {
      let vec = this.vectors.get(p)
      if (!vec) {
        vec = encode(`${p.path.replace(/\.[^./]+$/, '')}\n${p.title}\n${p.text}`)
        this.vectors.set(p, vec)
        if (++made % YIELD_EVERY === 0) await new Promise((resolve) => setImmediate(resolve))
      }
      passages.push(vec)
    }
    return { query: encode(query), passages }
  }

  get(): Promise<DocsIndex> {
    if (this.index && Date.now() - this.checkedAt < this.recheckMs) return Promise.resolve(this.index)
    this.pending ??= this.refresh().finally(() => {
      this.pending = null
    })
    return this.pending
  }

  private async refresh(): Promise<DocsIndex> {
    const files = await listDocFiles(this.roots)
    const stats = await Promise.all(files.map((f) => fs.stat(f).catch(() => null)))
    const usable = files.flatMap((f, i) => {
      const st = stats[i]
      return st?.isFile() && st.size <= MAX_FILE_BYTES ? [{ file: f, st }] : []
    })
    const signature = usable.map(({ file, st }) => `${file}\0${st.mtimeMs}\0${st.size}`).join('\n')
    if (this.index && signature === this.signature) {
      this.checkedAt = Date.now()
      return this.index
    }
    const passages: Passage[] = []
    const shown = new Map<string, string>()
    const seen = new Set<string>()
    for (const { file, st } of usable) {
      seen.add(file)
      let entry = this.cache.get(file)
      if (!entry || entry.mtimeMs !== st.mtimeMs || entry.size !== st.size) {
        let text: string
        try {
          text = await fs.readFile(file, 'utf8')
        } catch {
          continue
        }
        const rel = shownPath(file, this.roots)
        const ext = path.extname(file).toLowerCase()
        const parts = ext === '.md' || ext === '.markdown' ? chunkMarkdown(text) : chunkPlain(text)
        entry = {
          mtimeMs: st.mtimeMs,
          size: st.size,
          passages: parts.map(({ title, body }) => ({
            path: rel,
            title: title || '',
            text: body,
            defines: definesOf(title, body),
          })),
        }
        this.cache.set(file, entry)
      }
      shown.set(shownPath(file, this.roots), file)
      passages.push(...entry.passages)
    }
    for (const file of this.cache.keys()) if (!seen.has(file)) this.cache.delete(file)
    this.index = new DocsIndex(passages, shown)
    this.signature = signature
    this.checkedAt = Date.now()
    return this.index
  }
}
