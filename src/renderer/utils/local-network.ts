import { isLanAddress } from '@shared/utils/network_utils'

/**
 * Whether a failed request to this address may be macOS keeping the app off the local network: on a Mac, and the server
 * is another machine of that network. The request then never leaves the computer, so the server's log shows nothing.
 */
export function macMayBlockAddress(address: unknown): boolean {
  if (typeof address !== 'string' || !address || !/Macintosh/.test(navigator.userAgent)) return false
  // an API host may be typed without the scheme
  return isLanAddress(address.includes('://') ? address : `http://${address}`)
}
