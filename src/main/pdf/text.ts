/** Small text helpers shared by layout.ts and table.ts. */

export const median = (values: number[]) => {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/** Control characters and private-use glyphs (math/icon fonts) carry no text. */
export function cleanText(s: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-�]/g, '')
}

const SUPERSCRIPTS: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  '−': '⁻',
  '(': '⁽',
  ')': '⁾',
  n: 'ⁿ',
  i: 'ⁱ',
}
const SUBSCRIPTS: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
  '−': '₋',
  '(': '₍',
  ')': '₎',
}

/** A raised or lowered run as plain text: Unicode super/subscript digits when they exist, else ^x / _x. */
export function toScript(text: string, kind: 'sup' | 'sub'): string {
  const map = kind === 'sup' ? SUPERSCRIPTS : SUBSCRIPTS
  const chars = [...text.trim()]
  if (chars.length > 0 && chars.every((c) => c in map)) return chars.map((c) => map[c]).join('')
  return `${kind === 'sup' ? '^' : '_'}${text.trim()}`
}
