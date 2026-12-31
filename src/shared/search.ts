import { extractTags } from './tags'

/**
 * The search of the user's own chats and fragments: what the search window and the bar "find in this chat" have in
 * common. Words are found in their forms ("плитка" finds "плитку"), rarer words weigh more, the newer of two equal
 * matches stands first. The model's own search of the chats is in chat-history.ts.
 */

const DAY = 24 * 60 * 60 * 1000

/** Writing without spaces between words: a word may begin anywhere, and has no endings to cut off */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}]/u

const TAG_IN_QUERY = /(^|\s)#(\p{L}[\p{L}\p{N}_-]*)(?=\s|$)/gu

/** What was typed: the words, and the tags among them. `isTag` says whether anything has a tag that begins so. */
export function parseQuery(input: string, isTag: (start: string) => boolean): { words: string; tags: string[] } {
  const tags: string[] = []
  const words = input.replace(TAG_IN_QUERY, (whole, before: string, word: string) => {
    const tag = word.toLocaleLowerCase()
    // "#fff" and "#include" are words to look for when nothing is tagged so
    if (!isTag(tag)) return whole
    if (!tags.includes(tag)) tags.push(tag)
    return before
  })
  return { words: words.replace(/\s+/g, ' ').trim(), tags }
}

/** Whether a name (or a text) has, for each of `starts`, a tag that begins so: a tag is found while it is typed */
export function hasTagsBeginning(name: string, starts: string[]): boolean {
  if (starts.length === 0) return true
  const own = extractTags(name)
  return starts.every((s) => own.some((t) => t.startsWith(s)))
}

const quoted = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** "е" and "ё" are one letter here */
const loose = (s: string) => quoted(s).replace(/[её]/giu, '[её]')

function stem(word: string): string {
  if (/^\p{N}+$/u.test(word) || word.length <= 4 || NO_SPACES.test(word)) return word
  return word.slice(0, Math.max(4, word.length - 2))
}

/** The start of a word. The look behind comes after the letters, so that it is done only where they are. */
const startOf = (word: string) => {
  const s = loose(stem(word))
  return NO_SPACES.test(word) ? s : `${s}(?<![\\p{L}\\p{N}]${s})`
}
const wholeOf = (word: string) => (NO_SPACES.test(word) ? startOf(word) : `${startOf(word)}[\\p{L}\\p{N}]*`)

/** To the end of the word: what is marked is not cut off where the typing stopped */
const toWordEnd = (literal: string, typed: string) =>
  /[\p{L}\p{N}]$/u.test(typed) && !NO_SPACES.test(typed) ? `${literal}[\\p{L}\\p{N}]*` : literal

interface Query {
  terms: string[]
  /** the very letters that were typed; spaces of any kind and number between them */
  literal: string
  /** the same, with the rest of its last word */
  marked: string
}

function queryOf(words: string): Query | null {
  const typed = words.trim()
  if (!typed) return null
  const all = [...new Set(typed.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])]
  // one letter says nothing beside other words
  const terms = all.filter((w) => w.length > 1 || /\p{N}/u.test(w) || NO_SPACES.test(w))
  const literal = typed.split(/\s+/).map(loose).join('\\s+')
  return { terms, literal, marked: toWordEnd(literal, typed) }
}

/** Everything of the query that is to be shown as found in a text */
function markPattern(q: Query): RegExp {
  return new RegExp([q.marked, ...q.terms.map(wholeOf)].join('|'), 'giu')
}

export interface RankedText {
  index: number
  /** 1 when all the words are in it, less when some are missing, more when they stand as typed */
  score: number
}

/**
 * The texts that have the words, best first; `at` (when each was written) decides between equals, `bonus` lifts what is
 * worth more whatever its words are
 */
export function rankTexts(
  texts: string[],
  words: string,
  at: (index: number) => number,
  now: number,
  bonus: (index: number) => number = () => 0
): RankedText[] {
  const q = queryOf(words)
  if (!q) return []
  const starts = q.terms.map((w) => new RegExp(startOf(w), 'iu'))
  const literal = new RegExp(q.literal, 'iu')
  const found = texts.map((text) => starts.map((re) => re.test(text)))
  const weights = starts.map((_, k) => Math.log(1 + texts.length / Math.max(1, found.filter((f) => f[k]).length)))
  const total = weights.reduce((a, b) => a + b, 0)
  const scored: (RankedText & { covered: number })[] = []
  texts.forEach((text, index) => {
    const covered = found[index].filter(Boolean).length
    // the letters as typed count anywhere: a part of a word, "foo.bar(", a name with signs
    const asTyped = literal.test(text)
    if (covered === 0 && !asTyped) return
    const part = total > 0 ? weights.reduce((sum, w, k) => sum + (found[index][k] ? w : 0), 0) / total : 0
    scored.push({
      index,
      covered,
      score: covered === 0 ? 0.3 : part + (asTyped ? (starts.length > 1 ? 0.3 : 0.05) : 0),
    })
  })
  // one common word of a longer query is noise once other texts have several of the words
  const widest = scored.reduce((m, x) => Math.max(m, x.covered), 0)
  const needed = widest >= 2 ? Math.max(2, Math.ceil(widest / 2)) : widest
  const best = scored.reduce((m, x) => Math.max(m, x.score), 0)
  const fresh = (index: number) => 0.15 * Math.exp(-Math.max(0, now - at(index)) / (120 * DAY))
  return scored
    .filter((x) => x.covered >= needed || x.score >= best * 0.6)
    .map(({ index, score }) => ({ index, score: score + bonus(index) }))
    .map((x) => ({ ...x, order: x.score + fresh(x.index) }))
    .sort((a, b) => b.order - a.order || at(b.index) - at(a.index) || a.index - b.index)
    .map(({ index, score }) => ({ index, score }))
}

export interface TextPart {
  text: string
  /** one of the words that were looked for */
  hit: boolean
}

/** A short text cut at the words that were looked for */
export function markedParts(text: string, words: string): TextPart[] {
  const q = queryOf(words)
  if (!q) return text ? [{ text, hit: false }] : []
  const parts: TextPart[] = []
  let last = 0
  for (const m of text.matchAll(markPattern(q))) {
    if (!m[0]) continue
    if (m.index > last) parts.push({ text: text.slice(last, m.index), hit: false })
    parts.push({ text: m[0], hit: true })
    last = m.index + m[0].length
  }
  if (last < text.length) parts.push({ text: text.slice(last), hit: false })
  return parts
}

/** Characters of a line before the first word that was found: the word must be seen in a narrow window too */
const BEFORE = 40
const LINE = 240

/** One line of a text around the place where most of the words stand together */
export function lineAround(text: string, words: string): string {
  const q = queryOf(words)
  let at = 0
  if (q) {
    const typed = new RegExp(q.literal, 'iu').exec(text)
    if (typed) at = typed.index
    else {
      const places: { pos: number; term: number }[] = []
      q.terms.forEach((w, term) => {
        for (const m of text.matchAll(new RegExp(startOf(w), 'giu'))) {
          if (places.push({ pos: m.index, term }) >= 500 * (term + 1)) break
        }
      })
      places.sort((a, b) => a.pos - b.pos)
      let most = 0
      places.forEach((p, i) => {
        const near = new Set<number>()
        for (let k = i; k < places.length && places[k].pos - p.pos < LINE - BEFORE; k++) near.add(places[k].term)
        if (near.size > most) {
          most = near.size
          at = p.pos
        }
      })
    }
  }
  let from = Math.max(0, at - BEFORE)
  // not in the middle of a word
  if (from > 0) from += /^\S*\s?/.exec(text.slice(from, at))?.[0].length ?? 0
  const body = plainLine(text.slice(from, from + LINE))
  return `${from > 0 ? '…' : ''}${body}${from + LINE < text.length ? '…' : ''}`
}

/** Markdown without its signs, on one line */
export function plainLine(text: string): string {
  return withoutAddresses(text)
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*`~|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The text of links and pictures without their addresses, which the reader does not see */
export function withoutAddresses(text: string): string {
  return text.replace(/\]\([^()\s]*(\([^()\s]*\)[^()\s]*)*\)/g, ']')
}

/**
 * What the bar "find in this chat" steps through: a pattern, and how many times it is in each text. Several words are
 * looked for together, then in the messages that have all of them, then each by itself. `at` is a text that must have
 * something (the message a result of the search window leads to).
 */
export function findInTexts(texts: string[], words: string, at = -1): { pattern: RegExp; counts: number[] } | null {
  const q = queryOf(words)
  if (!q) return null
  const together = q.terms.length > 1 ? q.terms.map(wholeOf).join('[^\\p{L}\\p{N}]+') : q.terms.map(wholeOf).join('')
  const first = new RegExp([q.marked, together].filter(Boolean).join('|'), 'giu')
  const each = markPattern(q)
  const starts = q.terms.map((w) => new RegExp(startOf(w), 'iu'))
  const count = (pattern: RegExp, only: (text: string) => boolean = () => true) =>
    texts.map((text) => (only(text) ? [...text.matchAll(pattern)].filter((m) => m[0]).length : 0))
  const tries: (() => { pattern: RegExp; counts: number[] })[] = [
    () => ({ pattern: first, counts: count(first) }),
    () => ({ pattern: each, counts: count(each, (text) => starts.every((re) => re.test(text))) }),
    () => ({ pattern: each, counts: count(each) }),
  ]
  let found: { pattern: RegExp; counts: number[] } | null = null
  for (const attempt of q.terms.length > 1 ? tries : tries.slice(0, 1)) {
    const result = attempt()
    if (!result.counts.some((n) => n > 0)) continue
    found = result
    if (at < 0 || result.counts[at] > 0) break
  }
  return found
}
