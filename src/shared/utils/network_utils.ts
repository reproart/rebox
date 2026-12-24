/**
 * Whether an address is another machine on the user's own network (not this computer itself): what macOS lets an app
 * reach only when the user allows it ("Local Network" in the privacy settings).
 */
export function isLanAddress(url: string): boolean {
  try {
    const { hostname } = new URL(url)
    if (hostname.endsWith('.local')) return true
    // a link-local address, or one of the private ranges; loopback is this computer
    return /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)\d/.test(hostname)
  } catch {
    return false
  }
}

/**
 * 检查 URL 是否指向本地主机
 * @param url 要检查的 URL
 * @returns 如果是本地主机则返回 true
 */
export function isLocalHost(url: string): boolean {
  try {
    const { hostname } = new URL(url)
    if (hostname === 'localhost' || hostname === '[::1]' || hostname === '::1') return true
    if (hostname.startsWith('127.')) return true
    if (hostname.startsWith('192.168.')) return true
    if (hostname.startsWith('10.')) return true
    // 仅匹配 172.16.0.0 - 172.31.255.255
    const match = hostname.match(/^172\.(\d{1,3})\./)
    if (match) {
      const second = Number(match[1])
      return second >= 16 && second <= 31
    }
  } catch (_) {
    /* ignore malformed URL */
    return false
  }
  return false
}
