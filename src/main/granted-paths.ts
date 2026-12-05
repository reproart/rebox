import path from 'node:path'

/**
 * File paths the user handed to the app: chosen in a file dialog or dropped on the window. The
 * preload reports them to the main process (the page cannot: it has no `send`, and `webUtils`
 * gives a path only for a File the browser got from the user). Main-process handlers that read a
 * file by a path the page names, such as adding a file to a knowledge base, check it here, so a
 * script in the page cannot ask for ~/.ssh/id_rsa by typing the path.
 */

const TTL_MS = 60 * 60 * 1000
const MAX_ENTRIES = 5000
const granted = new Map<string, number>()

const key = (file: string) => path.resolve(file)

export function grantPath(file: string, now = Date.now()): void {
  if (typeof file !== 'string' || !file || !path.isAbsolute(file)) return
  const k = key(file)
  granted.delete(k) // re-insert so the oldest entry is the first
  granted.set(k, now + TTL_MS)
  for (const [entry, until] of granted) {
    if (granted.size <= MAX_ENTRIES && until > now) break
    granted.delete(entry)
  }
}

export function isPathGranted(file: string, now = Date.now()): boolean {
  if (typeof file !== 'string' || !file || !path.isAbsolute(file)) return false
  const until = granted.get(key(file))
  if (until === undefined) return false
  if (until <= now) {
    granted.delete(key(file))
    return false
  }
  return true
}

/** tests only */
export function clearGrantedPaths(): void {
  granted.clear()
}
