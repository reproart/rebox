import type { Note } from './notes'
import { displayName, extractTags, hasAllTags, isProjectTag, nameWithoutTags, tagCounts } from './tags'
import type { ScheduledTask, TaskRun } from './tasks'
import { nameForTags, TELEGRAM_TAG } from './telegram-tag'

/**
 * The start screen: what happened while the user was away, where they stopped, and what comes next; and, with a tag
 * chosen, everything that carries it. Only the sorting out of data is here, see renderer/components/home.
 */

const DAY = 24 * 60 * 60 * 1000
/** A result nobody looked at for this long is not news any more */
export const RUN_SHOWN_MS = 7 * DAY
export const RUNS_SHOWN = 5
/** What was left longer ago than this is not "where I stopped" */
export const CONTINUE_MS = 30 * DAY

export interface HomeChat {
  id: string
  name: string
  /** when it was last used */
  at: number
  hasTelegram?: boolean
}

export interface HomeBook {
  path: string
  title: string
  progress: number
  openedAt: number
}

export type FinishedTask = ScheduledTask & { lastRun: TaskRun }

/** The runs the user has not seen yet, the newest first. `seen`: the time of the last run seen, by task. */
export function unseenRuns(tasks: ScheduledTask[], seen: Record<string, number>, now: number): FinishedTask[] {
  return tasks
    .filter(
      (t): t is FinishedTask => !!t.lastRun && t.lastRun.at > (seen[t.id] ?? 0) && now - t.lastRun.at < RUN_SHOWN_MS
    )
    .sort((a, b) => b.lastRun.at - a.lastRun.at)
    .slice(0, RUNS_SHOWN)
}

/** `seen` with the last runs of these tasks in it, and without tasks that are gone; the same object when nothing changed */
export function markRunsSeen(
  seen: Record<string, number>,
  runs: ScheduledTask[],
  tasks: ScheduledTask[]
): Record<string, number> {
  const news = runs.filter((t) => t.lastRun && t.lastRun.at > (seen[t.id] ?? 0))
  if (news.length === 0) return seen
  const known = new Set(tasks.map((t) => t.id))
  return Object.fromEntries([
    ...Object.entries(seen).filter(([id]) => known.has(id)),
    ...news.map((t) => [t.id, t.lastRun?.at ?? 0] as const),
  ])
}

/** The task that runs next */
export function nextTask(tasks: ScheduledTask[], now: number): (ScheduledTask & { nextRunAt: number }) | undefined {
  return tasks
    .filter((t): t is ScheduledTask & { nextRunAt: number } => t.enabled && t.nextRunAt !== null && t.nextRunAt > now)
    .sort((a, b) => a.nextRunAt - b.nextRunAt)[0]
}

/** Where the user stopped: the last chat (not one a new result is shown from), the last book not read to its end, the last note */
export function whereStopped(
  data: { chats: HomeChat[]; books: HomeBook[]; notes: Note[]; runs: FinishedTask[] },
  now: number
): { chat?: HomeChat; book?: HomeBook; note?: Note } {
  const recent = (at: number) => now - at < CONTINUE_MS
  const shown = new Set(data.runs.map((r) => r.lastRun.sessionId))
  const newest = <T>(list: T[], at: (x: T) => number) =>
    list.filter((x) => recent(at(x))).sort((a, b) => at(b) - at(a))[0] as T | undefined
  return {
    chat: newest(
      data.chats.filter((c) => !shown.has(c.id)),
      (c) => c.at
    ),
    book: newest(
      data.books.filter((b) => b.progress < 0.99),
      (b) => b.openedAt
    ),
    note: newest(data.notes, noteTime),
  }
}

export const noteTime = (note: Pick<Note, 'createdAt' | 'updatedAt'>) => note.updatedAt ?? note.createdAt

/** The app writes these itself; a daily task would soon make them the most used, so they stand after the user's own */
const APP_TAGS = ['task', TELEGRAM_TAG]

/** The tags of chats, notes and tasks together, the most used first; those of the notes folder come already counted */
export function homeTags(data: {
  chats: HomeChat[]
  notes: Note[]
  tasks: ScheduledTask[]
  folderTags: { tag: string; count: number }[]
  bases?: { name: string }[]
}): { tag: string; count: number }[] {
  const own = tagCounts([
    ...data.chats.map((c) => nameForTags(c)),
    ...data.notes.map((n) => n.text),
    ...data.tasks.map((t) => t.name),
    ...(data.bases ?? []).map((b) => b.name),
  ])
  const counts = new Map(own.map(({ tag, count }) => [tag, count]))
  for (const { tag, count } of data.folderTags) counts.set(tag, (counts.get(tag) ?? 0) + count)
  const byApp = (tag: string) => Number(APP_TAGS.includes(tag))
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => byApp(a.tag) - byApp(b.tag) || b.count - a.count || a.tag.localeCompare(b.tag))
}

/**
 * A task makes a chat for each run ("Prices #home — Dec 31, 9:00 AM #task", see packages/tasks/runner.ts): of those
 * with the same name only the newest is kept, or a daily task would bury everything else under its tag.
 */
export function withoutOlderRuns(chats: HomeChat[]): HomeChat[] {
  const newest = new Map<string, HomeChat>()
  const base = (c: HomeChat) =>
    hasAllTags(c.name, ['task']) ? nameWithoutTags(c.name).replace(/\s+—\s+[^—]*$/, '') : undefined
  for (const c of chats) {
    const name = base(c)
    if (name === undefined) continue
    const other = newest.get(name)
    if (!other || c.at > other.at) newest.set(name, c)
  }
  return chats.filter((c) => {
    const name = base(c)
    return name === undefined || newest.get(name) === c
  })
}

export type TaggedItem =
  /** `main`: #project is in its name too, so it is the one the project is talked over in */
  | { kind: 'chat'; id: string; title: string; at: number; main?: boolean }
  | { kind: 'note'; id: string; title: string; at: number }
  | { kind: 'file'; id: string; title: string; at: number }
  | { kind: 'task'; id: string; title: string; at: number | null }
  | { kind: 'base'; id: string; title: string; at: null }

/** Everything with the tag: chats and notes, the newest first, then the tasks; of a task's runs only the last */
export function taggedItems(
  tag: string,
  data: {
    chats: HomeChat[]
    notes: Note[]
    tasks: ScheduledTask[]
    /** the notes of the folder that have the tag */
    files: { id: string; name: string; mtimeMs: number }[]
    /** knowledge bases, with tags in their names as chats have */
    bases?: { id: number; name: string }[]
  }
): TaggedItem[] {
  const dated = [
    ...(tag === 'task' ? data.chats : withoutOlderRuns(data.chats))
      .filter((c) => hasAllTags(nameForTags(c), [tag]))
      .map((c) => ({
        kind: 'chat' as const,
        id: c.id,
        title: displayName(c.name),
        at: c.at,
        ...(extractTags(c.name).some(isProjectTag) ? { main: true } : {}),
      })),
    ...data.notes
      .filter((n) => hasAllTags(n.text, [tag]))
      .map((n) => ({ kind: 'note' as const, id: n.id, title: noteTitle(n.text), at: noteTime(n) })),
    ...data.files.map((f) => ({ kind: 'file' as const, id: f.id, title: displayName(f.name), at: f.mtimeMs })),
  ].sort((a, b) => b.at - a.at)
  return [
    ...dated,
    ...data.tasks
      .filter((t) => hasAllTags(t.name, [tag]))
      .map((t) => ({
        kind: 'task' as const,
        id: t.id,
        title: displayName(t.name),
        at: t.enabled ? t.nextRunAt : null,
      })),
    ...(data.bases ?? [])
      .filter((b) => hasAllTags(b.name, [tag]))
      .map((b) => ({ kind: 'base' as const, id: String(b.id), title: displayName(b.name), at: null })),
  ]
}

/** The same by kind, each a list of its own: a chat is not looked for among documents. The main chat stands first. */
export function byKind(items: TaggedItem[]): { chats: TaggedItem[]; texts: TaggedItem[]; others: TaggedItem[] } {
  const chats = items.filter((x) => x.kind === 'chat')
  return {
    chats: [...chats.filter((x) => x.main), ...chats.filter((x) => !x.main)],
    texts: items.filter((x) => x.kind === 'note' || x.kind === 'file'),
    others: items.filter((x) => x.kind === 'task' || x.kind === 'base'),
  }
}

/** Markdown as one plain line, for a short look at a text */
export function excerpt(text: string, max = 220): string {
  const plain = text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/<[^>\n]{1,200}>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*\|?[\s:|-]{3,}$/gm, ' ')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/[*_`~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > max ? `${plain.slice(0, max).trimEnd()}…` : plain
}

/** A note has no name: its first line that is not only tags stands for one */
export function noteTitle(text: string): string {
  for (const line of text.split('\n')) {
    const title = excerpt(nameWithoutTags(line), 80)
    if (title) return title
  }
  return extractTags(text)
    .map((t) => `#${t}`)
    .join(' ')
}
