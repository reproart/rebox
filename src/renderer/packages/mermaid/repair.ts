/**
 * What models get wrong in Mermaid, put right before it is drawn. Two kinds: colours of their own on which the words
 * cannot be read (always looked at), and texts that the parser does not take without quotes (only when it has refused).
 */

const NAMED: Record<string, string> = {
  white: '#ffffff',
  black: '#000000',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  orange: '#ffa500',
  purple: '#800080',
  pink: '#ffc0cb',
  gray: '#808080',
  grey: '#808080',
  lightgray: '#d3d3d3',
  lightgrey: '#d3d3d3',
  lightblue: '#add8e6',
  lightgreen: '#90ee90',
  lightyellow: '#ffffe0',
  lightpink: '#ffb6c1',
  cyan: '#00ffff',
}

const DARK_WORDS = '#1f1f24'
const LIGHT_WORDS = '#ffffff'

/** Relative luminance (WCAG), or undefined for a colour that is not understood */
function luminance(colour: string): number | undefined {
  const text = colour.trim().toLowerCase()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(NAMED[text] ?? text)?.[1]
  const rgb = /^rgb\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*\)$/.exec(text)
  const parts = hex
    ? (hex.length === 3 ? [...hex].map((x) => x + x) : (hex.match(/../g) ?? [])).map((x) => Number.parseInt(x, 16))
    : rgb?.slice(1).map(Number)
  if (!parts) return undefined
  const [r, g, b] = parts.map((v) => {
    const x = v / 255
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)

/**
 * A model colours a box (`style A fill:#e1f5fe`, `classDef ok fill:…`) and does not think of the words in it, which
 * are light in the dark theme. They get a colour that can be read there; one the model chose stays if it can be read.
 */
export function readableColours(source: string): string {
  return source.replace(/^([ \t]*(?:style|classDef)[ \t]+\S+[ \t]+)([^\n]*)$/gm, (line, head: string, rest: string) => {
    const end = /;?[ \t]*$/.exec(rest)?.[0] ?? ''
    const css = rest.slice(0, rest.length - end.length)
    const ground = luminance(/(?:^|,)\s*fill\s*:\s*(rgb\([^)]*\)|[^,;]+)/i.exec(css)?.[1] ?? '')
    if (ground === undefined) return line
    const chosen = /(?:^|,)\s*color\s*:\s*(rgb\([^)]*\)|[^,;]+)/i.exec(css)
    const words = chosen ? luminance(chosen[1]) : undefined
    if (chosen && (words === undefined || contrast(ground, words) >= 3)) return line
    const best = contrast(ground, 0.014) >= contrast(ground, 1) ? DARK_WORDS : LIGHT_WORDS
    const kept = chosen ? css.replace(chosen[0], '').replace(/^\s*,/, '') : css
    return `${head}${kept}${kept ? ',' : ''}color:${best}${end}`
  })
}

const quoted = (text: string) => `"${text.trim().replace(/"/g, '#quot;')}"`
const isQuoted = (text: string) => /^\s*"[^"]*"\s*$/.test(text)

/** What may follow a node in a line: an arrow, another node, a class, or nothing */
const AFTER_NODE = String.raw`(?=\s*(?:$|;|:::|&|<?-{2,}|<?-\.|<?={2,}|~~~|[ox]-{2}|%%))`
const NODE = String.raw`([\p{L}\p{N}_][\p{L}\p{N}_.-]*)`

/** Words in the boxes and on the arrows of a flowchart, in quotes: brackets in them end a box too early */
function quoteFlowchart(source: string): string {
  const box = (open: string, close: string, not: string) =>
    new RegExp(`${NODE}${open}(?![${not}])(.+?)${close}${AFTER_NODE}`, 'gmu')
  const shapes: [RegExp, string, string][] = [
    [box(String.raw`\[`, String.raw`\]`, String.raw`\[(/\\"`), '[', ']'],
    [box(String.raw`\{`, String.raw`\}`, '{"'), '{', '}'],
    [box(String.raw`\(`, String.raw`\)`, String.raw`(\["`), '(', ')'],
  ]
  return source
    .split('\n')
    .map((line) => {
      if (/^\s*(?:style|classDef|class|linkStyle|click|subgraph|direction|%%)/.test(line)) return line
      let out = line
      for (const [shape, open, close] of shapes) {
        out = out.replace(shape, (_all, id: string, words: string) => `${id}${open}${quoted(words)}${close}`)
      }
      return out.replace(/\|([^|"\n]+)\|/g, (_all, words: string) => `|${quoted(words)}|`)
    })
    .join('\n')
}

/** The parser of charts takes bare Latin words alone: names of months in Russian need quotes */
function quoteChart(source: string): string {
  return source
    .split('\n')
    .map((line) => {
      const title = /^(\s*title\s+)(.+)$/.exec(line)
      if (title) return isQuoted(title[2]) ? line : `${title[1]}${quoted(title[2])}`
      const axis = /^(\s*[xy]-axis\s+)(.*)$/.exec(line)
      if (!axis) return line
      // [name] then a list of names, or a range of numbers
      const parts = /^(.*?)\s*(\[.*\]|-?[\d.]+\s*-->\s*-?[\d.]+)?\s*$/.exec(axis[2])
      const name = parts?.[1] ?? ''
      const list = parts?.[2] ?? ''
      const items = list.startsWith('[')
        ? `[${list
            .slice(1, -1)
            .split(',')
            .map((x) => (isQuoted(x) || /^\s*-?[\d.]+\s*$/.test(x) ? x.trim() : quoted(x)))
            .join(', ')}]`
        : list
      return `${axis[1]}${[name && !isQuoted(name) ? quoted(name) : name, items].filter(Boolean).join(' ')}`
    })
    .join('\n')
}

/** The same of a quadrant chart: its axes, its four fields and its points */
function quoteQuadrants(source: string): string {
  const name = (text: string) => (isQuoted(text) ? text.trim() : quoted(text))
  return source
    .split('\n')
    .map((line) => {
      const axis = /^(\s*[xy]-axis\s+)(.+?)(?:\s*-->\s*(.+?))?\s*$/.exec(line)
      if (axis) return `${axis[1]}${name(axis[2])}${axis[3] ? ` --> ${name(axis[3])}` : ''}`
      const field = /^(\s*quadrant-[1-4]\s+)(.+?)\s*$/.exec(line)
      if (field) return `${field[1]}${name(field[2])}`
      const point = /^(\s*)(\S.*?)(\s*:\s*\[[^\]]*\].*)$/.exec(line)
      return point ? `${point[1]}${name(point[2])}${point[3]}` : line
    })
    .join('\n')
}

const eachLine = (source: string, mend: (line: string) => string) => source.split('\n').map(mend).join('\n')

const MENDS: [kind: RegExp, mend: (source: string) => string][] = [
  [/^(?:flowchart|graph)$/, quoteFlowchart],
  [/^xychart/, quoteChart],
  [/^quadrantChart$/, quoteQuadrants],
  // a slice: "name" : number
  [/^pie$/, (s) => eachLine(s, (l) => l.replace(/^(\s*)([^\s":][^":]*?)(\s*:\s*[\d.]+\s*)$/, '$1"$2"$3'))],
  // a semicolon would end the message
  [
    /^sequenceDiagram$/,
    (s) => eachLine(s, (l) => l.replace(/^([^:]*:)(.*;.*)$/, (_a, who, said) => who + plain(said))),
  ],
  [
    /^gitGraph$/,
    (s) =>
      eachLine(s, (l) => l.replace(/^(\s*(?:branch|checkout|switch|merge)\s+)([^\s"]*[^\x20-\x7e][^\s"]*)/, '$1"$2"')),
  ],
  [/^architecture/, (s) => s.replace(/\[([^\]"\n]+)\]/g, (_all, words: string) => `[${quoted(words)}]`)],
  // brackets in the words of a shape; bare words may have them
  [
    /^mindmap$/,
    (s) =>
      eachLine(s, (l) =>
        l.replace(
          /^(\s*[^\s([{]*)(\(\(|\[)(?!")(.+?)(\)\)|\])(\s*)$/,
          (_a, id, o, w, c, e) => id + o + quoted(w) + c + e
        )
      ),
  ],
]
const plain = (said: string) => said.replace(/;(?=.)/g, '#59;')

/** The same diagram with the usual slips mended; undefined when there is nothing here to mend */
export function mended(source: string): string | undefined {
  // the kind is the first word after remarks and a header of settings
  const body = source.replace(/^\s*---\n[\s\S]*?\n---\n/, '').replace(/^\s*%%.*$/gm, '')
  const kind = /^\s*([\w-]+)/.exec(body)?.[1] ?? ''
  const out = MENDS.find(([of]) => of.test(kind))?.[1](source)
  return out === undefined || out === source ? undefined : out
}
