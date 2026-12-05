import dns from 'node:dns'
import net from 'node:net'

// Rebox: parse_link is called by the model, and the URL may come from a page the model has read
// (prompt injection). Such requests must never reach the user's machine or local network.

/** True for loopback, private, link-local, CGNAT, multicast, reserved and unspecified addresses. */
export function isPrivateAddress(address: string): boolean {
  let ip = address.trim().toLowerCase()
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1)
  const zone = ip.indexOf('%')
  if (zone !== -1) ip = ip.slice(0, zone)

  const family = net.isIP(ip)
  if (family === 4) return isPrivateV4(ip.split('.').map(Number))
  if (family === 6) return isPrivateV6(ip)
  // not an IP at all: refuse rather than guess
  return true
}

function isPrivateV4([a, b, c]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127) return true // this network, private, loopback
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT
  if (a === 169 && b === 254) return true // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true // IETF protocol, TEST-NET-1
  if (a === 192 && b === 168) return true
  if (a === 198 && (b === 18 || b === 19)) return true // benchmarking
  if (a === 198 && b === 51 && c === 100) return true // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true // TEST-NET-3
  if (a >= 224) return true // multicast, reserved, broadcast
  return false
}

function isPrivateV6(ip: string): boolean {
  const words = expandV6(ip)
  if (!words) return true
  const [w0, w1, w2, w3, w4, w5, w6, w7] = words
  if (words.every((w) => w === 0)) return true // ::
  if (words.slice(0, 7).every((w) => w === 0) && w7 === 1) return true // ::1
  // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d) and NAT64 (64:ff9b::/96): check the embedded v4
  const embedded = [(w6 >> 8) & 255, w6 & 255, (w7 >> 8) & 255, w7 & 255]
  if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0 && (w5 === 0xffff || w5 === 0)) {
    return isPrivateV4(embedded)
  }
  if (w0 === 0x64 && w1 === 0xff9b && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0) return isPrivateV4(embedded)
  if ((w0 & 0xfe00) === 0xfc00) return true // fc00::/7 unique local
  if ((w0 & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
  if ((w0 & 0xffc0) === 0xfec0) return true // fec0::/10 site-local (deprecated)
  if ((w0 & 0xff00) === 0xff00) return true // multicast
  if (w0 === 0x2001 && w1 === 0x0db8) return true // documentation
  if (w0 === 0x2002) return isPrivateV4([(w1 >> 8) & 255, w1 & 255, (w2 >> 8) & 255]) // 6to4
  return false
}

function expandV6(ip: string): number[] | null {
  let text = ip
  // trailing dotted v4: ::ffff:1.2.3.4
  const lastColon = text.lastIndexOf(':')
  const tail = text.slice(lastColon + 1)
  if (tail.includes('.')) {
    if (net.isIP(tail) !== 4) return null
    const [a, b, c, d] = tail.split('.').map(Number)
    text = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const missing = 8 - head.length - rest.length
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest]
  const words = all.map((w) => Number.parseInt(w, 16))
  return words.length === 8 && words.every((w) => Number.isInteger(w) && w >= 0 && w <= 0xffff) ? words : null
}

export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BlockedUrlError'
  }
}

/** Scheme and host checks that need no DNS. Throws BlockedUrlError. */
export function assertPublicUrl(url: URL): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BlockedUrlError(`Only http and https links can be read, not ${url.protocol}`)
  }
  if (url.username || url.password) {
    throw new BlockedUrlError('Links with a login and password are not read')
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!host) throw new BlockedUrlError('The link has no host')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new BlockedUrlError(`${host} is a local address; only public sites are read`)
  }
  // the URL parser already turns 0x7f.1, 2130706433 and 017700000001 into dotted form
  if (net.isIP(host.startsWith('[') ? host.slice(1, -1) : host) && isPrivateAddress(host)) {
    throw new BlockedUrlError(`${host} is a private address; only public sites are read`)
  }
}

/**
 * A `lookup` for http.request that refuses private addresses at connect time. Checking here, not
 * before the request, closes the DNS-rebinding gap: the address checked is the address connected to.
 */
export function guardedLookup(
  hostname: string,
  options: dns.LookupOptions | undefined,
  callback: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void
): void {
  dns.lookup(hostname, { ...(options ?? {}), all: true }, (err, addresses) => {
    if (err) return callback(err, '')
    const list = addresses as dns.LookupAddress[]
    const bad = list.find((a) => isPrivateAddress(a.address))
    if (bad || list.length === 0) {
      return callback(new BlockedUrlError(`${hostname} resolves to a private address; only public sites are read`), '')
    }
    if (options?.all) return callback(null, list)
    callback(null, list[0].address, list[0].family)
  })
}
