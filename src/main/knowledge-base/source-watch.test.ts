// @vitest-environment node
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { kbSupportedExtensions } from '../../shared/knowledge-base'
import { isRelevantChange, SourceWatcher, type WatchFn } from './source-watch'

const EXT = kbSupportedExtensions({ extended: false, images: false })

describe('isRelevantChange', () => {
  it('takes notes and documents, also in subfolders', () => {
    expect(isRelevantChange('a.md', EXT)).toBe(true)
    expect(isRelevantChange('sub/dir/report.PDF', EXT)).toBe(true)
    expect(isRelevantChange('sub\\win.docx', EXT)).toBe(true)
  })
  it('ignores hidden files and folders, node_modules and other kinds of file', () => {
    for (const p of [
      '.obsidian/workspace.json',
      'a/.git/index',
      '.hidden.md',
      'node_modules/x/readme.md',
      'notes/app.log',
      'image.exe',
    ]) {
      expect(isRelevantChange(p, EXT)).toBe(false)
    }
  })
  it('lets a name without extension through (a folder), and an unknown name', () => {
    expect(isRelevantChange('some folder', EXT)).toBe(true)
    expect(isRelevantChange(null, EXT)).toBe(true)
    expect(isRelevantChange('', EXT)).toBe(true)
  })
})

describe('SourceWatcher', () => {
  let now = 0
  let due: number[]
  let handles: (EventEmitter & {
    close: () => void
    fire: (name: string | null) => void
    closed: boolean
    path: string
  })[]
  let watchFn: WatchFn

  const make = (over: Partial<ConstructorParameters<typeof SourceWatcher>[0]> = {}) =>
    new SourceWatcher({
      onDue: (id) => due.push(id),
      watch: watchFn,
      now: () => now,
      quietMs: 60_000,
      maxWaitMs: 600_000,
      minIntervalMs: 120_000,
      ...over,
    })
  const target = (id = 1, folder = '/notes') => ({ id, path: folder, extensions: EXT })
  const advance = (ms: number) => {
    now += ms
    vi.advanceTimersByTime(ms)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    now = 1_000_000
    due = []
    handles = []
    watchFn = (folder, _o, listener) => {
      const h = Object.assign(new EventEmitter(), {
        closed: false,
        path: folder,
        close() {
          h.closed = true
        },
        fire: (name: string | null) => listener('change', name),
      })
      handles.push(h)
      return h
    }
  })
  afterEach(() => vi.useRealTimers())

  it('asks for a scan once the folder has been quiet', () => {
    const w = make()
    w.sync([target()])
    handles[0].fire('a.md')
    advance(59_000)
    expect(due).toEqual([])
    advance(2_000)
    expect(due).toEqual([1])
    w.stopAll()
  })

  it('waits on while changes keep coming, then scans once for all of them', () => {
    const w = make()
    w.sync([target()])
    for (let i = 0; i < 5; i++) {
      handles[0].fire(`note${i}.md`)
      advance(30_000)
    }
    expect(due).toEqual([])
    advance(31_000)
    expect(due).toEqual([1])
    w.stopAll()
  })

  it('scans a folder that is never quiet no later than the maximum wait after the first change', () => {
    const w = make()
    w.sync([target()])
    handles[0].fire('a.md')
    for (let t = 0; t < 700_000 && due.length === 0; t += 10_000) {
      advance(10_000)
      handles[0].fire('a.md')
    }
    expect(due).toEqual([1])
    expect(now - 1_000_000).toBeLessThanOrEqual(610_000)
    w.stopAll()
  })

  it('does not scan the same folder twice within the minimum interval', () => {
    const w = make({ quietMs: 1_000 })
    w.sync([target()])
    advance(200_000) // long enough since the start
    handles[0].fire('a.md')
    advance(1_500)
    expect(due).toEqual([1])
    handles[0].fire('b.md')
    advance(1_500)
    expect(due).toEqual([1]) // quiet, but too soon after the last scan
    advance(120_000)
    expect(due).toEqual([1, 1])
    w.stopAll()
  })

  it('ignores changes that cannot matter', () => {
    const w = make()
    w.sync([target()])
    handles[0].fire('.obsidian/workspace.json')
    handles[0].fire('node_modules/pkg/readme.md')
    handles[0].fire('debug.log')
    advance(700_000)
    expect(due).toEqual([])
    w.stopAll()
  })

  it('starts and stops watchers as the folders come and go', () => {
    const w = make()
    w.sync([target(1, '/a'), target(2, '/b')])
    expect(handles.map((h) => h.path)).toEqual(['/a', '/b'])
    w.sync([target(2, '/b')])
    expect(handles[0].closed).toBe(true)
    expect(w.status(1)).toBe('off')
    expect(w.status(2)).toBe('on')
    w.sync([target(2, '/b')]) // nothing new: the same watcher goes on
    expect(handles).toHaveLength(2)
    w.sync([])
    expect(handles[1].closed).toBe(true)
  })

  it('forgets a pending scan when the folder is no longer watched', () => {
    const w = make()
    w.sync([target()])
    handles[0].fire('a.md')
    w.sync([])
    advance(700_000)
    expect(due).toEqual([])
  })

  it('marks a folder it cannot watch as failed and tries again on the next sync', () => {
    let fail = true
    const original = watchFn
    watchFn = (f, o, l) => {
      if (fail)
        throw Object.assign(new Error('ENOSPC: System limit for number of file watchers reached'), { code: 'ENOSPC' })
      return original(f, o, l)
    }
    const w = make()
    w.sync([target()])
    expect(w.status(1)).toBe('failed')
    fail = false
    w.sync([target()])
    expect(w.status(1)).toBe('on')
    expect(handles).toHaveLength(1)
  })

  it('marks a watcher that reports an error as failed and closes it', () => {
    const w = make()
    w.sync([target()])
    handles[0].fire('a.md')
    handles[0].emit('error', new Error('EPERM'))
    expect(w.status(1)).toBe('failed')
    expect(handles[0].closed).toBe(true)
    advance(700_000)
    expect(due).toEqual([]) // nothing is pending from a watcher that is gone
  })
})

describe('with the file system', () => {
  it('sees a new file in a subfolder (recursive watching of this system)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kbwatch-'))
    fs.mkdirSync(path.join(dir, 'sub'))
    const due: number[] = []
    const w = new SourceWatcher({ onDue: (id) => due.push(id), quietMs: 150, maxWaitMs: 2_000, minIntervalMs: 0 })
    w.sync([{ id: 1, path: dir, extensions: EXT }])
    try {
      if (w.status(1) === 'failed') return // a system without recursive watching: the fallback is the scheduled scan
      await new Promise((r) => setTimeout(r, 100))
      fs.writeFileSync(path.join(dir, 'sub', 'new.md'), 'hello')
      for (let i = 0; i < 40 && due.length === 0; i++) await new Promise((r) => setTimeout(r, 100))
      expect(due).toEqual([1])
    } finally {
      w.stopAll()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
