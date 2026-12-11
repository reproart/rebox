/**
 * Tags of a chat live in its name: "Sales report #work". There is no field and no library of tags: the user writes them
 * (or asks the model to), and the list of tags is whatever the names hold. A tag is `#` at the start of a word, then a
 * letter and at least one more letter, digit, `_` or `-`; so `#1`, `C#` and `a#b` are not tags. Tags are compared
 * without regard to case.
 */

const TAG = /(^|\s)#(\p{L}[\p{L}\p{N}_-]+)/gu

/** Words after `#` that are code and not tags: C preprocessor lines and the like */
const NOT_TAGS = new Set([
  'include',
  'define',
  'pragma',
  'ifdef',
  'ifndef',
  'endif',
  'else',
  'elif',
  'undef',
  'region',
  'endregion',
])

export const normalizeTag = (word: string): string => word.replace(/^#/, '').toLocaleLowerCase()

export type NameToken = { type: 'text'; value: string } | { type: 'tag'; value: string; tag: string }

/** The name cut into plain text and tags, in order; joined again it is the name */
export function tokenizeName(name: string): NameToken[] {
  const tokens: NameToken[] = []
  let last = 0
  for (const m of name.matchAll(TAG)) {
    const start = (m.index ?? 0) + m[1].length
    if (start > last) tokens.push({ type: 'text', value: name.slice(last, start) })
    tokens.push({ type: 'tag', value: `#${m[2]}`, tag: normalizeTag(m[2]) })
    last = start + 1 + m[2].length
  }
  if (last < name.length) tokens.push({ type: 'text', value: name.slice(last) })
  return tokens
}

/** The tags of a name, lower case, each once, in the order they stand */
export function extractTags(name: string): string[] {
  const out: string[] = []
  for (const t of tokenizeName(name)) if (t.type === 'tag' && !out.includes(t.tag)) out.push(t.tag)
  return out
}

/** The name with its tags taken out: what is left to read as the title */
export function nameWithoutTags(name: string): string {
  return tokenizeName(name)
    .filter((t) => t.type === 'text')
    .map((t) => t.value)
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The chat's tags that all of `selected` are among: the filter narrows with every tag */
export function hasAllTags(name: string, selected: string[]): boolean {
  if (selected.length === 0) return true
  const own = new Set(extractTags(name))
  return selected.every((t) => own.has(normalizeTag(t)))
}

/** Every tag of the names with how many names carry it, the most used first, then alphabetical */
export function tagCounts(names: string[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const name of names) for (const tag of extractTags(name)) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

/**
 * The tags the user wrote in a message, to put in the chat's title: not those inside code (a fence or `inline`), and
 * not the words that are code even outside it (`#include`).
 */
export function hashtagsFromUserText(text: string): string[] {
  const prose = text.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ')
  return extractTags(prose).filter((t) => !NOT_TAGS.has(t))
}

/** The title with those of `tags` it does not have yet added at the end */
export function withTags(title: string, tags: string[]): string {
  const own = new Set(extractTags(title))
  const missing = tags.filter((t) => !own.has(normalizeTag(t)))
  return missing.length === 0 ? title : `${title} ${missing.map((t) => `#${normalizeTag(t)}`).join(' ')}`.trim()
}

/**
 * A chat's name as it is shown: without its tags, which are for filtering and not for reading. A name that is
 * nothing but tags is shown as it is, so that a row is never blank.
 */
export function displayName(name: string): string {
  return nameWithoutTags(name) || name
}
