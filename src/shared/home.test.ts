import { describe, expect, it } from 'vitest'
import {
  excerpt,
  type HomeChat,
  byKind,
  homeTags,
  markRunsSeen,
  nextTask,
  noteTitle,
  RUN_SHOWN_MS,
  taggedItems,
  unseenRuns,
  whereStopped,
} from './home'
import type { Note } from './notes'
import type { ScheduledTask } from './tasks'

const NOW = 1_800_000_000_000
const HOUR = 3_600_000
const task = (id: string, over: Partial<ScheduledTask> = {}): ScheduledTask => ({
  id,
  name: id,
  prompt: 'p',
  schedule: { kind: 'daily', time: '08:00' },
  enabled: true,
  telegram: false,
  createdAt: 0,
  nextRunAt: null,
  ...over,
})
const run = (id: string, at: number, sessionId = `chat-${id}`) =>
  task(id, { lastRun: { at, status: 'done', sessionId } })
const chat = (id: string, at: number, name = id): HomeChat => ({ id, name, at })
const note = (id: string, text: string, createdAt = NOW): Note => ({ id, text, createdAt })

describe('unseenRuns', () => {
  it('shows a result until it was seen, a newer one again, and an old one no more', () => {
    const tasks = [run('a', NOW - HOUR), run('b', NOW - 2 * HOUR), run('old', NOW - RUN_SHOWN_MS - 1), task('never')]
    expect(unseenRuns(tasks, {}, NOW).map((t) => t.id)).toEqual(['a', 'b'])
    expect(unseenRuns(tasks, { a: NOW - HOUR, b: NOW - 5 * HOUR }, NOW).map((t) => t.id)).toEqual(['b'])
  })

  it('is marked by task, forgets tasks that are gone, and keeps the object when nothing changed', () => {
    const a = run('a', NOW)
    const seen = markRunsSeen({ gone: 1 }, [a], [a])
    expect(seen).toEqual({ a: NOW })
    expect(markRunsSeen(seen, [a], [a])).toBe(seen)
  })
})

describe('nextTask', () => {
  it('is the nearest one that is on', () => {
    const tasks = [
      task('late', { nextRunAt: NOW + 5 }),
      task('off', { nextRunAt: NOW + 1, enabled: false }),
      task('soon', { nextRunAt: NOW + 2 }),
    ]
    expect(nextTask(tasks, NOW)?.id).toBe('soon')
    expect(nextTask([], NOW)).toBeUndefined()
  })
})

describe('whereStopped', () => {
  it('is the last of each kind, without the chat of a result shown above and a book that is read', () => {
    const runs = unseenRuns([run('digest', NOW, 'c1')], {}, NOW)
    const books = [
      { path: 'done', title: 'Done', progress: 1, openedAt: NOW },
      { path: 'half', title: 'Half', progress: 0.4, openedAt: NOW - HOUR },
    ]
    const found = whereStopped(
      {
        chats: [chat('c1', NOW), chat('c2', NOW - HOUR)],
        books,
        notes: [note('n', 'text', NOW - 90 * 24 * HOUR)],
        runs,
      },
      NOW
    )
    expect(found.chat?.id).toBe('c2')
    expect(found.book?.path).toBe('half')
    expect(found.note).toBeUndefined()
  })
})

describe('tags', () => {
  const data = {
    chats: [chat('c1', 5, 'Tiles #home'), { ...chat('c2', 9, 'Phone'), hasTelegram: true }],
    notes: [note('n1', '# Questions\n#home', 7)],
    tasks: [task('t1', { name: 'Prices #home', nextRunAt: 50 })],
  }

  it('are counted over chats, notes, tasks and the folder', () => {
    expect(
      homeTags({
        ...data,
        folderTags: [
          { tag: 'home', count: 2 },
          { tag: 'work', count: 1 },
        ],
      })
    ).toEqual([
      { tag: 'home', count: 5 },
      { tag: 'work', count: 1 },
      // written by the app itself: after the user's own
      { tag: 'telegram', count: 1 },
    ])
  })

  it('gather what carries them: the newest first, tasks last, names without tags', () => {
    const items = taggedItems('home', { ...data, files: [{ id: 'a.md', name: 'Plan', mtimeMs: 6 }] })
    expect(items.map((i) => [i.kind, i.title])).toEqual([
      ['note', 'Questions'],
      ['file', 'Plan'],
      ['chat', 'Tiles'],
      ['task', 'Prices'],
    ])
  })
})

describe('the lists of a project', () => {
  it('keep the chats apart from documents, the one with #project first', () => {
    const items = taggedItems('audio', {
      chats: [chat('new', 9, 'Codec #audio'), chat('main', 2, 'Audio #project #audio'), chat('old', 1, 'ESP32 #audio')],
      notes: [note('n', 'Splines #audio', 8)],
      tasks: [task('t', { name: 'News #audio' })],
      files: [{ id: 'f.md', name: 'to fix #audio', mtimeMs: 10 }],
      bases: [{ id: 1, name: 'Papers #audio' }],
    })
    const { chats, texts, others } = byKind(items)
    expect(chats.map((x) => x.id)).toEqual(['main', 'new', 'old'])
    expect(texts.map((x) => x.title)).toEqual(['to fix', 'Splines'])
    expect(others.map((x) => x.kind)).toEqual(['task', 'base'])
  })
})

describe('the chats of a daily task', () => {
  const day = (n: number) => chat(`d${n}`, n, `Prices #home — Dec ${n}, 9:00 AM #task`)

  it('are one line, the last run, among the things of a tag, and all there under #task', () => {
    const chats = [day(1), day(3), day(2), chat('own', 4, 'Tiles — which ones #home')]
    const data = { chats, notes: [], tasks: [], files: [] }
    expect(taggedItems('home', data).map((i) => i.id)).toEqual(['own', 'd3'])
    expect(taggedItems('task', data)).toHaveLength(3)
  })
})

describe('excerpt and noteTitle', () => {
  it('leave plain words of Markdown', () => {
    expect(excerpt('## News\n\n- **One** [link](https://x.y)\n- `two`\n```js\ncode\n```')).toBe('News One link two')
    expect(excerpt('| a | b |\n|---|---|\n| 1 | 2 |')).toBe('a b 1 2')
    expect(excerpt('word '.repeat(100), 20)).toHaveLength(20)
  })

  it('take the first line that says something', () => {
    expect(noteTitle('#home #work\n\n**Ask** the electrician\nmore')).toBe('Ask the electrician')
    expect(noteTitle('#home')).toBe('#home')
  })
})
