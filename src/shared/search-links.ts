/** Links of search results */

/**
 * Bing gives its results as its own redirects (`bing.com/ck/a?…&u=a1aHR0…`), which hide the site and the real address.
 * The address is in `u`: "a1" and then the link in base64. Any other link is returned as it is.
 */
export function realLink(link: string): string {
  try {
    const url = new URL(link)
    if (/(^|\.)bing\.com$/.test(url.hostname) && url.pathname.startsWith('/ck/')) {
      const u = url.searchParams.get('u')
      if (u?.startsWith('a1')) {
        const b64 = u.slice(2).replace(/-/g, '+').replace(/_/g, '/')
        const decoded = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
        if (/^https?:\/\//.test(decoded)) return decoded
      }
    }
  } catch {
    // not a link, or not one that can be read: as it is
  }
  return link
}
