import fs from 'node:fs'
import path from 'node:path'

/**
 * config.json holds the provider API keys in plain text, so it and its copies are readable by their
 * owner only (0600). Windows has no such mode: its per-user folder is the protection there.
 */
export function restrictToOwner(file: string): boolean {
  if (process.platform === 'win32') return false
  try {
    if ((fs.statSync(file).mode & 0o077) === 0) return false
    fs.chmodSync(file, 0o600)
    return true
  } catch {
    return false
  }
}

/** The files of `dir` whose names match, made owner-only; returns how many were changed */
export function restrictMatching(dir: string, match: (name: string) => boolean): number {
  let changed = 0
  try {
    for (const name of fs.readdirSync(dir)) {
      if (match(name) && restrictToOwner(path.join(dir, name))) changed++
    }
  } catch {
    // an unreadable folder has nothing to protect here
  }
  return changed
}
