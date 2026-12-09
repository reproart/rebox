import log from 'electron-log/main'
import path from 'path'

export function resolveHtmlPath(htmlFileName: string) {
  if (process.env.NODE_ENV === 'development') {
    return process.env['ELECTRON_RENDERER_URL']
  }
  return `file://${path.resolve(__dirname, '../renderer/', htmlFileName)}`
}

export function sliceTextWithEllipsis(text: string, maxLength: number) {
  if (text.length <= maxLength) {
    return text
  }
  // 这里添加了一些根据文本的随机性，避免内容被截断
  const headLength = Math.floor(maxLength * 0.4) + Math.floor(text.length * 0.1)
  const tailLength = Math.floor(maxLength * 0.5)
  const head = text.slice(0, headLength)
  const tail = text.slice(-tailLength)

  return head + tail
}

/**
 * Whether the main window may navigate to `target` while showing `current`: only within the app's
 * own page (the same file with another hash or query, or the dev server's origin). A page that got
 * the window away from the app would have the preload's channels and no web security.
 */
export function isAppNavigation(target: string, current: string): boolean {
  try {
    const to = new URL(target)
    const from = new URL(current)
    if (from.protocol === 'file:') return to.protocol === 'file:' && to.pathname === from.pathname
    return to.origin === from.origin
  } catch {
    return false
  }
}

/**
 * Whether a permission request is the app's own page asking for the microphone (voice input): audio only,
 * from the app's page, not from a frame inside a message (an artifact) or another page.
 */
export function isAppMicrophoneRequest(
  request: { permission: string; mediaTypes?: string[]; requestingUrl?: string },
  appUrl: string
): boolean {
  if (request.permission !== 'media') return false
  const types = request.mediaTypes ?? []
  if (types.length === 0 || types.some((t) => t !== 'audio')) return false
  return !!request.requestingUrl && isAppNavigation(request.requestingUrl, appUrl)
}

const OPEN_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

/**
 * Whether a link from the renderer may go to `shell.openExternal`. Links come from what the user clicks,
 * but also from what the model or a web page wrote, so only web and mail links open.
 */
export function isOpenableLink(link: string): boolean {
  try {
    return OPEN_LINK_PROTOCOLS.has(new URL(link).protocol)
  } catch {
    return false
  }
}

// 初始化后，dev 模式可以收集到 renderer 层日志，但 electron 打包后无法正常工作
// log.initialize()

export function getLogger(logId: string) {
  const logger = log.create({ logId })
  logger.transports.console.format = '{h}:{i}:{s}.{ms} › [{logId}] › {text}'
  logger.transports.file.format = '[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}] [{logId}] {text}'
  return logger
}
