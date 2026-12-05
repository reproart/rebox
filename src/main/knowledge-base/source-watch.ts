import fs from 'node:fs'
import path from 'node:path'

/**
 * Watches the folders connected to knowledge bases and says when one of them should be scanned.
 *
 * A change does not start indexing at once: embedding costs time and, for a cloud model, money, and
 * a note editor saves every few seconds. A scan is due when the folder has been quiet for QUIET_MS,
 * but not later than MAX_WAIT_MS after the first change (a folder that is never quiet is still
 * scanned), and never sooner than MIN_INTERVAL_MS after the previous scan. Events about hidden
 * files and folders, node_modules and files of a kind the knowledge base does not take are
 * ignored: an editor's own settings file changes all the time. The scan itself (source-sync.ts)
 * remains the truth; events only say when to run it.
 *
 * Where the system cannot watch (the inotify limit on Linux, a folder that went away, no recursive
 * watching) the folder is marked `failed`; the owner then falls back to scanning on a timer.
 * No Electron and no database here.
 */

export const QUIET_MS = 60_000
export const MAX_WAIT_MS = 10 * 60_000
export const MIN_INTERVAL_MS = 2 * 60_000

const SKIP_DIRS = new Set(['node_modules', '__pycache__', 'venv', 'dist', 'build', 'target'])

/** Whether a change to this path (relative to the folder) can matter for the knowledge base. */
export function isRelevantChange(relative: string | null | undefined, extensions: Set<string>): boolean {
  if (!relative) return true // the platform did not say what changed: scan to be safe
  const parts = relative.split(/[\\/]+/).filter(Boolean)
  if (parts.some((p) => p.startsWith('.') || SKIP_DIRS.has(p))) return false
  const ext = path.extname(parts[parts.length - 1] ?? '').toLowerCase()
  // a name without an extension may be a folder (moved, deleted): it matters
  return ext === '' || extensions.has(ext)
}

export interface WatchHandle {
  close(): void
  on(event: 'error', listener: (err: Error) => void): unknown
}

export type WatchFn = (
  folder: string,
  options: { recursive: boolean },
  listener: (event: string, filename: string | null) => void
) => WatchHandle

export interface WatchTarget {
  id: number
  path: string
  extensions: Set<string>
}

interface State {
  target: WatchTarget
  handle: WatchHandle | null
  failed: boolean
  first: number | null
  last: number | null
  lastScan: number
  timer: ReturnType<typeof setTimeout> | null
}

export interface WatcherOptions {
  /** a scan of this folder is due */
  onDue: (sourceId: number) => void
  watch?: WatchFn
  now?: () => number
  quietMs?: number
  maxWaitMs?: number
  minIntervalMs?: number
}

export class SourceWatcher {
  private states = new Map<number, State>()
  private readonly watch: WatchFn
  private readonly now: () => number
  private readonly quietMs: number
  private readonly maxWaitMs: number
  private readonly minIntervalMs: number

  constructor(private readonly options: WatcherOptions) {
    this.watch = options.watch ?? ((folder, o, listener) => fs.watch(folder, o, listener))
    this.now = options.now ?? Date.now
    this.quietMs = options.quietMs ?? QUIET_MS
    this.maxWaitMs = options.maxWaitMs ?? MAX_WAIT_MS
    this.minIntervalMs = options.minIntervalMs ?? MIN_INTERVAL_MS
  }

  /** Watches exactly these folders: new ones are started, ones that are gone stopped, failed ones tried again. */
  sync(targets: WatchTarget[]): void {
    const wanted = new Map(targets.map((t) => [t.id, t]))
    for (const [id] of this.states) if (!wanted.has(id)) this.stopOne(id)
    for (const target of targets) {
      const existing = this.states.get(target.id)
      if (existing && existing.target.path === target.path && !existing.failed) {
        existing.target = target // the extensions may have changed
        continue
      }
      if (existing) this.stopOne(target.id)
      this.start(target)
    }
  }

  /** 'on': events arrive; 'failed': the system could not watch it; 'off': not watched. */
  status(sourceId: number): 'on' | 'failed' | 'off' {
    const s = this.states.get(sourceId)
    return !s ? 'off' : s.failed ? 'failed' : 'on'
  }

  stopAll(): void {
    for (const id of [...this.states.keys()]) this.stopOne(id)
  }

  private start(target: WatchTarget): void {
    const state: State = {
      target,
      handle: null,
      failed: false,
      first: null,
      last: null,
      lastScan: Number.NEGATIVE_INFINITY,
      timer: null,
    }
    this.states.set(target.id, state)
    try {
      state.handle = this.watch(target.path, { recursive: true }, (_event, filename) => this.onEvent(state, filename))
      state.handle.on('error', () => this.fail(state))
    } catch {
      // the inotify limit, a folder that is not there, no recursive watching on this system
      this.fail(state)
    }
  }

  private fail(state: State): void {
    state.failed = true
    try {
      state.handle?.close()
    } catch {
      // already closed
    }
    state.handle = null
    if (state.timer) clearTimeout(state.timer)
    state.timer = null
  }

  private stopOne(id: number): void {
    const state = this.states.get(id)
    if (!state) return
    if (state.timer) clearTimeout(state.timer)
    try {
      state.handle?.close()
    } catch {
      // already closed
    }
    this.states.delete(id)
  }

  private onEvent(state: State, filename: string | null): void {
    if (!isRelevantChange(filename, state.target.extensions)) return
    const now = this.now()
    state.first ??= now
    state.last = now
    this.schedule(state)
  }

  private schedule(state: State): void {
    if (state.first === null || state.last === null) return
    const quiet = Math.min(state.last + this.quietMs, state.first + this.maxWaitMs)
    const dueAt = Math.max(quiet, state.lastScan + this.minIntervalMs)
    if (state.timer) clearTimeout(state.timer)
    state.timer = setTimeout(() => this.fire(state), Math.max(0, dueAt - this.now()))
    state.timer.unref?.()
  }

  private fire(state: State): void {
    state.timer = null
    state.first = null
    state.last = null
    state.lastScan = this.now()
    this.options.onDue(state.target.id)
  }
}
