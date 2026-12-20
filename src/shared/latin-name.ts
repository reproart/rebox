/**
 * A file name in Latin letters from any text: Russian and Ukrainian are transliterated, accents are taken off, other
 * scripts that cannot be written in Latin are dropped. Lower case words joined with "-" (`plan-remonta-kvartiry`):
 * the same name works on every system, in every sync service and in every command line.
 */

const CYRILLIC: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'yo',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'shch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
  // Ukrainian and Belarusian
  і: 'i',
  ї: 'yi',
  є: 'ye',
  ґ: 'g',
  ў: 'u',
}

const OTHER: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' }

export const LATIN_NAME_MAX = 60

export function transliterate(text: string): string {
  let out = ''
  // Cyrillic is mapped before accents are taken off: "й" and "ё" would fall apart into a plain letter and an accent
  for (const ch of text.toLowerCase().normalize('NFC')) {
    const known = CYRILLIC[ch] ?? OTHER[ch]
    if (known !== undefined) {
      out += known
      continue
    }
    for (const part of ch.normalize('NFKD')) {
      if (/[\u0300-\u036f]/.test(part)) continue // an accent taken off its letter
      out += OTHER[part] ?? part
    }
  }
  return out
}

/** `name` as a Latin file name without the extension, or '' when nothing of it can be written in Latin */
export function latinFileBase(name: string, max = LATIN_NAME_MAX): string {
  const words = transliterate(name)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
  let out = ''
  for (const w of words) {
    const next = out ? `${out}-${w}` : w
    if (next.length > max) {
      // a first word longer than the limit is cut; otherwise the name ends at the word before
      if (!out) out = w.slice(0, max)
      break
    }
    out = next
  }
  return out
}

/** "answer-20261221-1405": for a text with no Latin letters or digits to make a name of */
export function datedFileBase(prefix: string, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${prefix}-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`
}
