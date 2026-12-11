/**
 * A piece of rendered HTML (what a selection inside a message holds) back to Markdown, so that a passage saved as a
 * note keeps its links, lists, code, tables and formulas, which `selection.toString()` loses. It reads what the
 * Markdown component draws: formulas come back from the TeX KaTeX keeps in each, a code block gets its language
 * from `data-code-language`, a picture its address from `data-original-src`, and what is only the app's own control
 * (`data-note-skip`, buttons) is left out.
 */

const SKIP_TAGS = new Set(['script', 'style', 'button', 'svg', 'canvas', 'noscript', 'template', 'textarea', 'input'])
const HEADING = /^h([1-6])$/

interface Ctx {
  /** inside a code block or inline code: text is kept as it is */
  literal: boolean
}

const isElement = (node: Node): node is Element => node.nodeType === 1

function tex(el: Element): string {
  return (el.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? '').trim()
}

function fence(code: string, language: string): string {
  const body = code.replace(/\n$/, '')
  // longer than any run of backticks inside
  const ticks = '`'.repeat(Math.max(3, ...Array.from(body.matchAll(/`+/g)).map((m) => m[0].length + 1)))
  return `\n\n${ticks}${language}\n${body}\n${ticks}\n\n`
}

function inlineCode(text: string): string {
  const run = Math.max(0, ...Array.from(text.matchAll(/`+/g)).map((m) => m[0].length))
  const ticks = '`'.repeat(run + 1)
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return `${ticks}${pad}${text}${pad}${ticks}`
}

function children(node: Node, ctx: Ctx): string {
  let out = ''
  for (const child of Array.from(node.childNodes)) out += walk(child, ctx)
  return out
}

/** Text of a cell or heading on one line */
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

function listItems(list: Element, ctx: Ctx): string {
  const ordered = list.tagName.toLowerCase() === 'ol'
  let n = Number.parseInt(list.getAttribute('start') ?? '1', 10)
  if (!Number.isFinite(n)) n = 1
  const lines: string[] = []
  for (const item of Array.from(list.children)) {
    if (item.tagName.toLowerCase() !== 'li') continue
    const marker = ordered ? `${n++}. ` : '- '
    const body = children(item, ctx)
      .replace(/^\n+|\n+$/g, '')
      .replace(/\n{3,}/g, '\n\n')
      // a list inside an item follows its text directly
      .replace(/\n\n(?=\s*(?:[-*]|\d+\.) )/g, '\n')
    const pad = ' '.repeat(marker.length)
    lines.push(
      marker +
        body
          .split('\n')
          .map((line, i) => (i === 0 || line === '' ? line : pad + line))
          .join('\n')
    )
  }
  return `\n\n${lines.join('\n')}\n\n`
}

function table(el: Element, ctx: Ctx): string {
  const rows = Array.from(el.querySelectorAll('tr')).map((tr) =>
    Array.from(tr.children)
      .filter((c) => /^t[dh]$/i.test(c.tagName))
      .map((c) => oneLine(children(c, ctx)).replace(/\|/g, '\\|'))
  )
  if (rows.length === 0) return ''
  const width = Math.max(...rows.map((r) => r.length))
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ')} |`
  return `\n\n${[line(rows[0]), `| ${Array(width).fill('---').join(' | ')} |`, ...rows.slice(1).map(line)].join('\n')}\n\n`
}

function walk(node: Node, ctx: Ctx): string {
  if (node.nodeType === 3) {
    const text = node.textContent ?? ''
    return ctx.literal ? text : text.replace(/\s+/g, ' ')
  }
  if (node.nodeType === 11) return children(node, ctx) // a fragment
  if (!isElement(node)) return ''
  const tag = node.tagName.toLowerCase()
  if (SKIP_TAGS.has(tag) || node.hasAttribute('data-note-skip')) return ''

  // formulas: the TeX KaTeX keeps (the drawn glyphs under aria-hidden would be gibberish as text)
  if (node.classList.contains('katex-display')) {
    const t = tex(node)
    return t ? `\n\n$$\n${t}\n$$\n\n` : ''
  }
  if (node.classList.contains('katex')) {
    const t = tex(node)
    return t ? `$${t}$` : ''
  }
  if (node.getAttribute('aria-hidden') === 'true') return ''

  // a code block drawn by the app: its language is on the wrapper, its text in the <pre>
  const language = node.getAttribute('data-code-language')
  // react-markdown puts the app's block inside its own <pre>: the wrapper with the language is the one to read
  if (tag === 'pre' && node.querySelector('[data-code-language]')) return children(node, ctx)
  if (language !== null || tag === 'pre') {
    const pre = tag === 'pre' ? node : node.querySelector('pre')
    const code = pre ? (pre.textContent ?? '') : (node.textContent ?? '')
    const fromClass =
      /language-(\w+)/.exec(pre?.className ?? '')?.[1] ??
      /language-(\w+)/.exec(pre?.querySelector('code')?.className ?? '')?.[1]
    const lang = language ?? fromClass ?? ''
    return fence(code, lang === 'text' ? '' : lang)
  }

  const heading = HEADING.exec(tag)
  if (heading) {
    const text = oneLine(children(node, ctx))
    return text ? `\n\n${'#'.repeat(Number(heading[1]))} ${text}\n\n` : ''
  }

  switch (tag) {
    case 'a': {
      const href = node.getAttribute('href')?.trim() ?? ''
      const text = children(node, ctx).trim()
      if (!text) return ''
      return href && !href.startsWith('javascript:') ? `[${text}](${href})` : text
    }
    case 'img': {
      const src = node.getAttribute('data-original-src') || node.getAttribute('src') || ''
      const alt = node.getAttribute('alt') ?? ''
      return src && !src.startsWith('blob:') ? `![${alt}](${src})` : alt
    }
    case 'strong':
    case 'b': {
      const t = children(node, ctx)
      return t.trim() ? `**${t.trim()}**` : t
    }
    case 'em':
    case 'i': {
      const t = children(node, ctx)
      return t.trim() ? `*${t.trim()}*` : t
    }
    case 'del':
    case 's': {
      const t = children(node, ctx)
      return t.trim() ? `~~${t.trim()}~~` : t
    }
    case 'code': {
      const text = node.textContent ?? ''
      return text ? inlineCode(text) : ''
    }
    case 'br':
      return '\n'
    case 'hr':
      return '\n\n---\n\n'
    case 'blockquote': {
      const inner = children(node, ctx)
        .replace(/^\n+|\n+$/g, '')
        .replace(/\n{3,}/g, '\n\n')
      return inner
        ? `\n\n${inner
            .split('\n')
            .map((l) => (l ? `> ${l}` : '>'))
            .join('\n')}\n\n`
        : ''
    }
    case 'ul':
    case 'ol':
      return listItems(node, ctx)
    case 'table':
      return table(node, ctx)
    case 'p':
    case 'div':
    case 'section':
    case 'article':
    case 'figure':
    case 'figcaption':
    case 'details':
    case 'summary':
      return `\n\n${children(node, ctx)}\n\n`
    default:
      return children(node, ctx)
  }
}

/** The Markdown of a node or a fragment (a selection's `cloneContents()`), tidied: no stray blank lines or trailing spaces */
export function domToMarkdown(root: Node): string {
  return walk(root, { literal: false })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
