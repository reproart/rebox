import type { Session } from 'electron'
import log from 'electron-log/main'

/**
 * The window's page comes from a file, and Electron gives such a page what no web page has: it may read every file of
 * the disk, and run one as a script, also with `webSecurity` on. So what it asks for outside the folder of the page
 * itself is refused here. A file the user attaches or opens is read by the main process and does not come this way.
 */

/** The folder of a page, as the browser writes its address, with the slash at the end */
export const folderOf = (page: string) => new URL('.', page).href

/** Whether the address is a file in `folder` or below it, both as the browser writes them */
export function isInside(address: string, folder: string): boolean {
  try {
    const url = new URL(address)
    // ".." and "%2e%2e" are resolved by URL already; a hidden separator has no business in a name
    return url.protocol === 'file:' && !/%(2f|5c|00)/i.test(url.pathname) && url.href.startsWith(folder)
  } catch {
    return false
  }
}

/**
 * Lets the window load files of its page's folder and no others. Call it right before the page is loaded: the folder
 * is that of the first page asked for. It is not worked out from the path of the app, as the two are not written the
 * same everywhere (a `%` in a name, the letter of a disk, a network folder), and a mistake would leave no window.
 */
export function guardFiles(session: Session): void {
  let folder: string | null = null
  session.webRequest.onBeforeRequest({ urls: ['file:///*', 'file://*/*'] }, (details, callback) => {
    if (folder === null && details.resourceType === 'mainFrame') folder = folderOf(details.url)
    const cancel = folder === null || !isInside(details.url, folder)
    // not its name: the log is a thing people send to others
    if (cancel) log.warn(`files: refused the window a file outside the app (${details.resourceType})`)
    callback({ cancel })
  })
}
