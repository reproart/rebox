import dns from 'node:dns'
import { assertPublicUrl, isPrivateAddress } from './ssrf-guard'

// What the hidden browser window may request. The page's own scripts run, so every request the
// page makes (not only the first navigation) goes through this check, see render-page.ts.

const SKIPPED_TYPES = new Set(['image', 'media', 'font'])
const LOCAL_SCHEMES = new Set(['data:', 'blob:', 'about:'])

export type Resolver = (hostname: string) => Promise<string[]>

const systemResolver: Resolver = (hostname) =>
  new Promise((resolve, reject) =>
    dns.lookup(hostname, { all: true }, (err, list) => (err ? reject(err) : resolve(list.map((a) => a.address))))
  )

export interface RequestPolicy {
  /** true when the request may go out */
  allows(url: string, resourceType: string): Promise<boolean>
}

export function createRequestPolicy(resolver: Resolver = systemResolver): RequestPolicy {
  // one verdict per host for the lifetime of a window
  const hostVerdicts = new Map<string, Promise<boolean>>()

  async function hostIsPublic(host: string): Promise<boolean> {
    try {
      const addresses = await resolver(host)
      return addresses.length > 0 && addresses.every((a) => !isPrivateAddress(a))
    } catch {
      return false
    }
  }

  return {
    async allows(rawUrl, resourceType) {
      if (SKIPPED_TYPES.has(resourceType)) return false
      let url: URL
      try {
        url = new URL(rawUrl)
      } catch {
        return false
      }
      if (LOCAL_SCHEMES.has(url.protocol)) return true
      // web sockets follow the same rules as the page they belong to
      const asHttp = new URL(url.toString())
      if (asHttp.protocol === 'ws:') asHttp.protocol = 'http:'
      else if (asHttp.protocol === 'wss:') asHttp.protocol = 'https:'
      try {
        assertPublicUrl(asHttp)
      } catch {
        return false
      }
      const host = asHttp.hostname.replace(/^\[|\]$/g, '')
      // a literal IP was already checked by assertPublicUrl
      if (/^[\d.]+$/.test(host) || host.includes(':')) return true
      let verdict = hostVerdicts.get(host)
      if (!verdict) {
        verdict = hostIsPublic(host)
        hostVerdicts.set(host, verdict)
      }
      return verdict
    },
  }
}
