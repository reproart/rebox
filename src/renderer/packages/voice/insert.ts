/**
 * Puts dictated text into the input where the cursor is (or over the selection), with a space on a side
 * where it would stick to a word. Returns the new value and where the cursor goes: after the text.
 */
export function insertDictation(value: string, start: number, end: number, text: string) {
  const from = Math.max(0, Math.min(start, value.length))
  const to = Math.max(from, Math.min(end, value.length))
  const dictated = text.trim()
  if (!dictated) return { value, cursor: from }
  const before = value.slice(0, from)
  const after = value.slice(to)
  const lead = before && !/\s$/.test(before) ? ' ' : ''
  const tail = after && !/^\s/.test(after) ? ' ' : ''
  const inserted = `${lead}${dictated}${tail}`
  return { value: `${before}${inserted}${after}`, cursor: before.length + lead.length + dictated.length + tail.length }
}
