import { TELEGRAM_MAX_MESSAGE } from '../../shared/telegram'

// Rebox: a model's Markdown for Telegram. Telegram's own Markdown modes are brittle (one stray
// character and the message is refused), so the text goes as the small HTML subset Telegram knows
// (b, i, s, code, pre, a, blockquote); everything else is escaped. Long text is cut at paragraph ends.

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const SAFE_LINK = /^(https?:\/\/|tg:\/\/|mailto:)/i

export function toTelegramHtml(markdown: string): string {
  const stash: string[] = []
  const keep = (html: string) => {
    stash.push(html)
    return `\uE000${stash.length - 1}\uE000`
  }

  let text = markdown.replace(/\r\n/g, '\n')
  // fenced code, whole
  text = text.replace(/```([\w+#.-]*)[^\n]*\n([\s\S]*?)(?:```|$)/g, (_m, lang: string, code: string) => {
    const cls = lang ? ` class="language-${escapeHtml(lang)}"` : ''
    return keep(`<pre><code${cls}>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`)
  })
  // inline code
  text = text.replace(/`([^`\n]+)`/g, (_m, code: string) => keep(`<code>${escapeHtml(code)}</code>`))
  // tables stay aligned in a monospace block
  text = text.replace(/(?:^\|.*\|[ \t]*\n?)+/gm, (block) => keep(`<pre>${escapeHtml(block.replace(/\n$/, ''))}</pre>`))

  text = escapeHtml(text)

  text = text
    .replace(/^#{1,6}[ \t]+(.+)$/gm, '<b>$1</b>')
    .replace(/^[ \t]*([-*+])[ \t]+/gm, '• ')
    .replace(/^[ \t]*(-{3,}|\*{3,}|_{3,})[ \t]*$/gm, '———')
    .replace(/\*\*([^*\n]+?)\*\*/g, '<b>$1</b>')
    .replace(/__([^_\n]+?)__/g, '<b>$1</b>')
    .replace(/(?<![\w*])\*([^*\n]+?)\*(?![\w*])/g, '<i>$1</i>')
    .replace(/(?<![\w_])_([^_\n]+?)_(?![\w_])/g, '<i>$1</i>')
    .replace(/~~([^~\n]+?)~~/g, '<s>$1</s>')
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, label: string, url: string) => {
      const raw = url.replace(/&amp;/g, '&')
      return SAFE_LINK.test(raw) ? `<a href="${raw.replace(/&/g, '&amp;').replace(/"/g, '%22')}">${label}</a>` : m
    })

  // quotes: consecutive "&gt; " lines become one blockquote
  text = text.replace(/(?:^&gt;[ \t]?.*(?:\n|$))+/gm, (block) => {
    const inner = block
      .replace(/\n$/, '')
      .split('\n')
      .map((l) => l.replace(/^&gt;[ \t]?/, ''))
      .join('\n')
    return `<blockquote>${inner}</blockquote>\n`
  })

  return text.replace(/\uE000(\d+)\uE000/g, (_m, i: string) => stash[Number(i)]).trim()
}

/** Plain text for the fallback when Telegram refuses the HTML */
export function toPlainText(markdown: string): string {
  return markdown
    .replace(/```[\w+#.-]*[^\n]*\n([\s\S]*?)(?:```|$)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim()
}

/** Cuts text into pieces of at most `max` characters, at paragraph ends, keeping code fences whole when it can */
export function splitMarkdown(markdown: string, max: number): string[] {
  const text = markdown.replace(/\r\n/g, '\n').trim()
  if (text.length <= max) return text ? [text] : []

  // blocks: fenced code as one block, other text by blank lines
  const blocks: string[] = []
  const fence = /```[\s\S]*?(?:```|$)/g
  let last = 0
  for (const m of text.matchAll(fence)) {
    const before = text.slice(last, m.index)
    if (before.trim()) blocks.push(...before.split(/\n{2,}/).filter((b) => b.trim()))
    blocks.push(m[0])
    last = (m.index ?? 0) + m[0].length
  }
  const rest = text.slice(last)
  if (rest.trim()) blocks.push(...rest.split(/\n{2,}/).filter((b) => b.trim()))

  const pieces: string[] = []
  let current = ''
  const flush = () => {
    if (current.trim()) pieces.push(current.trim())
    current = ''
  }
  for (const block of blocks) {
    for (const part of block.length > max ? cutBlock(block, max) : [block]) {
      if (current && current.length + part.length + 2 > max) flush()
      current += (current ? '\n\n' : '') + part
    }
  }
  flush()
  return pieces
}

/** One block longer than the limit: cut at line ends (code keeps its fence on every piece), else anywhere */
function cutBlock(block: string, max: number): string[] {
  const code = /^```([\w+#.-]*)[^\n]*\n([\s\S]*?)(?:```)?$/.exec(block)
  const open = code ? `\`\`\`${code[1]}\n` : ''
  const close = code ? '\n```' : ''
  const body = code ? code[2].replace(/\n$/, '') : block
  const room = Math.max(200, max - open.length - close.length)
  const out: string[] = []
  let current = ''
  const push = () => {
    if (current) out.push(`${open}${current}${close}`)
    current = ''
  }
  for (const line of body.split('\n')) {
    let rest = line
    while (rest.length > room) {
      if (current) push()
      out.push(`${open}${rest.slice(0, room)}${close}`)
      rest = rest.slice(room)
    }
    if (current && current.length + rest.length + 1 > room) push()
    current += (current ? '\n' : '') + rest
  }
  push()
  return out
}

export interface TelegramChunk {
  html: string
  plain: string
}

/** The answer as messages Telegram accepts: each as HTML and as plain text (fallback) */
export function telegramChunks(markdown: string): TelegramChunk[] {
  const result: TelegramChunk[] = []
  const walk = (source: string, max: number) => {
    for (const piece of splitMarkdown(source, max)) {
      const html = toTelegramHtml(piece)
      if (html.length > TELEGRAM_MAX_MESSAGE && max > 400) walk(piece, Math.floor(max / 2))
      else
        result.push({
          html: html.slice(0, TELEGRAM_MAX_MESSAGE),
          plain: toPlainText(piece).slice(0, TELEGRAM_MAX_MESSAGE),
        })
    }
  }
  walk(markdown, 3500)
  return result
}
